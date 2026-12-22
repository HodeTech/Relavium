# Reproducible acceptance findings

- **Date** 2026-12-20
- **Target** Development `fb1663642` · [Plan](plan.md) · [Expected results](cases.md)
- **Disposition on 20 December** Open pending correction and retest. Severity reflects impact on a user of this candidate. No application change was made during this run.
- **Follow-up** See [corrections and retests](../../../roadmap/phases/mvp-12/cli-uat-corrections.md). The observations below describe `fb1663642`. Source links point to the corresponding locations after correction.

## F01 · A working local model cannot be saved as the default on macOS

**High · I05 · CLI provider selection.** A user can chat with the model but cannot make that same model the default for either their project or account. The CLI incorrectly sends them back to inspect the connection.

1. Use [the controlled local connection](integrations.md#reproduction-details). Register, review and bind a keyless streaming model. Start each command in a new process.
2. `chat --provider uat-local --model uat-model --route default -p reply` returns 0 and the receiver counts one request. Omitting the route also works.
3. Run `models default uat-local/uat-model --route default --scope project` then repeat with `--scope user`. Both exit 2 with an unusable-connection diagnostic. JSON reports invalid_invocation. This also reproduced before any discovery refresh. Neither attempt generated a request.

**Controlled comparison.** In the same unmodified bundle a test-only preloader initialized the existing native permission adapter before selection. Cold, initialized, cold runs gave **2, 0, 2 for each scope**. The initialized path saved the choice. A subsequent `chat -p reply` reached the right model once. Both paths still refused a disabled provider. Independent terminal approval and a separate binding-policy fixture reproduced the problem. In an isolated Linux arm64 GNU container on Node 22.23.2 the same command returned 0 twice in each scope without preloading. Explicit chat and default chat each made one request, then a disabled provider correctly returned 2.

[Selection](../../../../apps/cli/src/commands/model-preferences.ts#L171) reaches [route selection](../../../../apps/cli/src/commands/chat-entry-model.ts#L137) and the [registry check](../../../../apps/cli/src/providers/approval-registry.ts#L31). On macOS the [native accessor](../../../../apps/cli/src/engine/tool-host/fs-native-metadata.ts#L176) requires preparation. Check initialization ordering as in [route pricing](../../../../apps/cli/src/commands/models-route-pricing.ts#L125). Retest in new processes without preloading, for both scopes, a changed route, withdrawn consent, disabled provider and unavailable adapter. Keep all permission checks intact.

## F02 · A repeated approval reports a stopped run while work continues

**Medium · W15 and W16 · CLI resume and spending.** A pipeline repeating a confirmed, identified decision can interpret active work as a failed run. The message can cause unnecessary recovery attempts. No duplicate dispatch was observed.

1. Pause a workflow before a synthetic slow agent. Approve the exact gate in process A. Hold its single streaming request open for six seconds.
2. While that request is active, repeat the same `gate <run> --gate <gate> --approve --json` in process B. Repeat separately for a budget checkpoint with the same gate and amount.
3. The [human](../../../reference/cli/commands.md#relavium-gate) and [budget](../../../reference/cli/commands.md#relavium-budget-resume) contracts call for a resolved decision to return 0 without work. Process B returned 2 with invalid_invocation and warned about a charge before the run stopped. A fresh status query showed running and zero pending gates.
4. The owner finished with exit 0 and one receiver request. After settlement the same repeat returned 0. Both families reproduced twice. A separate 8.5-second human-gate trial confirmed the mismatch and verified follow output.

Compare [resume ordering](../../../../apps/cli/src/run-core/resume-run.ts#L597) with [the warning](../../../../apps/cli/src/providers/route-spend-replay.ts#L107). Distinguish confirmed duplicate decisions from an unresolved send. Retest each family during and after live dispatch, with stale, unknown and next pending IDs and uncertain receipts. Require correct classification and zero repeated effects.

## F03 · Incomplete sample inputs yield a successful but meaningless result

**Low · W04 · Examples.** Run `relavium run ./hello.relavium.yaml --json` using the [download](../../../../site/hello.relavium.yaml#L5). Both fields are optional. With neither supplied, exit 0 reports `Hello, undefined!` and count null. Supplying only one fixes just its own field. A separate profile reproduced all three cases. Ada and 3 return the documented greeting and 6. A copy with both fields required refuses omission with exit 2.

The engine honors the declaration. Align the example's required flags or defaults across the download, embedded sample, README and both manuals. Recheck missing, blank, zero and normal input, plus the site smoke. Home's form already checks its own values.

## F04 · Import conflict says “a agent”

**Low · W13 · CLI authoring.** Import a workflow whose ID already belongs to an agent. Even with --force the CLI correctly refuses the cross-kind conflict and preserves the original. The candidate’s [conflict message](../../../../apps/cli/src/authoring/authoring.ts#L500) used the wrong article. Test both directions with and without force after correcting the wording.

## F05 · Revisiting a paused decision repeats the accessibility announcement

**Medium · T08 · CLI Home and accessibility.** Two fresh inline terminals independently emitted one, two and then three copies of the same announcement when the user reopened the same pending gate twice. There was still one pending decision and the seven events did not change. An output tap distinguished the new lines from terminal reflow. There was no extra execution. [TERM-01](terminal.md#term-01--reopening-a-parked-gate-repeats-the-inline-announcement) records keys, controls, affected code and the retest. A user should hear a fresh announcement only for a materially changed decision.

## F06 · Three export controls no longer match the current implementation

**Blocker · R02 · CLI export and verification tooling.** A required engineering gate fails on the unmodified revision. All three corresponding shards subsequently stopped at preflight. The check cannot establish its expected test coverage for the two export paths. This observation alone establishes no incorrect data release.

1. In a clean checkout with frozen dependencies run `pnpm test:acceptance-tools`. Of 1,240 tests, 1,239 passed. The preflight at [provenance.test.mjs](../../../../tools/causal-controls/provenance.test.mjs#L273) failed.
2. Run `node --test --test-name-pattern 'every declared filesystem and secrets anchor' tools/causal-controls/provenance.test.mjs`. The isolated run again failed on export-command-review-notice, export-live-review-notice and export-live-interactive-notice-routing.
3. The [three controls](../../../../tools/secrets-controls/mutations.mjs#L844) still select older single-form output statements. [Command export](../../../../apps/cli/src/commands/chat-export.ts#L80) and [live export](../../../../apps/cli/src/commands/chat.ts#L3966) now distinguish plain, JSON and interactive output. The user-facing export flow itself succeeded in C03.

Review the tests against the intended format-specific notices. Require exact selection on current sources, green preflight, all existing export behaviour checks and all three check:secrets-mutations shards on the same revision. Do not weaken the comparison or omit a control.

## F07 · A successful chat turn can consume tokens with no visible answer

**Medium · C23 · Chat and terminal interaction.** A successful text request with an empty reply, no tool calls and known usage silently returns to the prompt. A user can repeat a metered request without knowing why nothing appeared. This is a usability gap against the UAT expectation. The candidate’s [reducer](../../../../apps/cli/src/render/tui/session-view-model.ts#L1012) and [its test](../../../../apps/cli/src/render/tui/session-view-model.test.ts#L717) counted the turn and omitted the empty entry. The linked version now shows a notice.

- [Local server reproduction](conversation.md#live-completion-without-a-visible-answer) covered standalone and hosted chat with 90 reported tokens.
- A separate built-in OpenAI adapter with simulated streaming transport reproduced it in Home at 110×32. The same empty success from `chat -p test` returned 0 with a notice that there was no reply text. Home showed one turn and ten tokens with no answer or explanation. A second request with text appeared and the totals became two turns and twenty tokens. Three user submissions made exactly three requests, including the one-shot. No automatic retry occurred.

Give live users a clear outcome for this case. Retest with a genuine empty success, a text answer, tool-only completion, an interrupted stream and a failed call in both interactive hosts. Preserve correct usage, script output, restoration and zero extra requests.

## F08 · Unsupported remote WebSocket gives no specific remedy

**Low · I09 · MCP registration.** The [reproduction and transport contract](web.md#remote-websocket-guidance) show that a remote WebSocket is correctly rejected with exit 2. The generic operator configuration message does not explain the permitted transport. Retest the dry run with a remote WebSocket, permitted local WebSocket and supported HTTP and SSE registrations. Require actionable guidance, unchanged admission and no network activity during setup.

## F09 · Offline YAML validation reports an unexpected CLI failure

**Medium · C16 · Conversational authoring.** From a connected chat open /author, select Validate YAML for review, choose Workflow and enter a single opening brace. Instead of identifying invalid YAML or a missing definition field, the CLI reports an unexpected failure and warns about repeating paid operations.

The [standalone trials](authoring.md) covered malformed input and valid controls. A second implementation of the trial on Home at 116×38 with a simulated OpenAI model saw the same warning. Its receiver count stayed at one, the earlier chat turn. No validation request was sent. Compare [paste validation](../../../../apps/cli/src/authoring/flow.ts) and the [general failure message](../../../../apps/cli/src/process/cli-error.ts#L49). Retest malformed syntax, missing nodes, wrong kind, allowed lengths, a valid definition and a genuinely unavailable dependency. Show a local correction, preserve work and never echo private input.

## F10 · Standalone chat exits with code 13 after draft generation

**High · C16 · CLI chat lifecycle and authoring.** In a fresh standalone chat using the simulated OpenAI route with gpt-5.4-mini, ask to create an agent summarizing short articles. Supply one valid controlled draft and wait for it to appear. Either /exit or two Ctrl+C presses return 13. The expected status is 4. When an ordinary turn is present the required resume summary also disappears. A draft alone does not require a resume hint. A save or launch is unnecessary. At response delays of 0, 385 and 1,500 ms the OpenAI fixture returned 13 in all three trials. A matched Anthropic fixture returned 4 each time. An ordinary chat and the same artifact supplied via offline validation exit normally.

[The standalone matrix](authoring.md#standalone-exit-finding) also covers declining and confirming a workflow launch. Three affected histories retained their session IDs, both original messages and expected run counts. Both completed workflows kept their output. All three were readable after restart and their resumed sessions exited 4. This establishes a broken exit and missing guidance. The tested histories showed no data loss.

Retest after successful, corrected and canceled draft generation, offline validation and declined and completed launches. Cover /exit, Ctrl+C twice, switching and reopening. Require no new provider dispatch on exit, a settled terminal, correct summary, preserved history and exact run counts. Investigate shared cleanup with F11.

## F11 · Applying a model change ends chat after independent perspectives

**High · C15 · CLI chat lifecycle and model selection.** In a disposable Auto profile with current consent and the simulated OpenAI route, run one completed three-perspective review. Select another model for this chat. The process exits 13 immediately, before the next prompt or model-changed notice. Direct /exit after that tool also gives 13. No call went to the newly selected model. A resumed chat used the earlier model and kept context. Ordinary Auto text and a separate read-only control switched successfully.

[The exact interaction, unsettled await warning and recovery](conversation.md#termination-after-independent-perspectives) distinguish this from the failure to persist a default in F01. Test a plain reply, read-only tool, independent perspectives and authoring in both hosts. Apply and cancel a model switch, send once, then exit and resume. Require the selected recipient only after confirmation, a usable prompt and the correct end code. F10 and F11 describe different triggers. Their common cause is unproven.

## F12 · A chat save collision suggests a flag the chat cannot use

**Low · C16 · Authoring recovery.** [The collision trial](authoring.md#collision-recovery-advice) introduced a second file with the reviewed agent ID before confirmation. The application preserved the other writer's bytes but suggested --force. Chat rejects this flag. Renaming the draft recovered and produced two valid agents. Offer the in-chat rename or keep action. Retest with two writers, canceled review, an updated destination and both agent and workflow collisions. Keep the existing no-overwrite protection.
