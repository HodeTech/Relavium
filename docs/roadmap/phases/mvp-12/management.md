# MVP-12 unit 10 — Model choice, settings and product language

> [Development results](results.md#integrated-chat-and-history) · Plan · [Phase](../mvp-12.md) · [Settings navigation](access.md) · [First use](entry-and-discovery.md)

S06–09, U02 IA-08, U05 T-01–30, U09 J-02/03/08/11/12. Agree on the vocabulary and section inventory before migrating settings surfaces. Close the unit by following the same person through setup, a model change, a failed request and recovery. Read [PR #106 corrections](../mvp-9/pr-106-corrections.md) and [the merge checkpoint](../mvp-9/implementation-log.md#pr-106-merge-checkpoint-2026-12-13) first.

## 10.1 Words that describe different actions

Apply the following choices to registry labels, help, hints, confirmations, empty states, error remedies and the [glossary](../../../glossary.md) as each surface lands. Keep flags, configuration keys, SDK identifiers, events, storage and exact shell identifiers intact. Unit 6 owns [answer verbs](reviews-and-questions.md) and unit 9 owns [human output](scripting.md).

| Use in the interface | Meaning and test |
|---|---|
| Chat · agent · worker | A person returns to a chat. An agent is the assistant or a reusable definition. A worker is one delegated execution. Name the parent and recipient. Use **Activity** for this chat, **Work** for Home navigation, **session** for technical context where needed. |
| Workflow · run · inline | A definition, an execution and a temporary execution mode. Distinguish export of a chat scaffold, export of a definition, and a confirmed run. “Queued” cannot imply “Started”. |
| Provider · connection · account · model | Vendor, saved way to reach a destination, billing identity and chosen model respectively. A check of models must name the actual connection being checked. Never promise account verification after a local catalog read. |
| Registration · tool · attachment · permission | Where to connect, what the server offers, the subset selected and the currently allowed operation. An allowlist from the repository is labelled as such. Distinguish “Saved”, “Checked”, “Available here” and “Allowed in Auto”. |
| Ask · Plan · Accept edits · Auto | Display names in prose and labels. Retain exact literals for typed input. Explain action, scope and time of effect. Use **This chat**, **This project**, **This device**, **Startup** consistently. |
| Instructions · window used · Notes | Label `/context` as instructions and sources. Use “window used” for model capacity. Keep `/remember` for Notes. Name what is stored, where and how to withdraw a lasting decision. Never call a permission a note. |
| End chat · stop turn · keep · deny | Keep `/cancel` compatible and explicit about ending chat. Use **Stop** for a running task, **Deny** for permission and **Keep** for declining a destructive action. Describe persisted local process consent explicitly. Avoid “Cancel” without its object when consequences differ. |
| Cost and coverage | A confirmed zero, nonzero below display precision, pending total, unreadable store, not read and unknown price are different states. Reserve “Free” for established free service terms. Show the source and period of a limit without guessing the remaining balance. |
| Undo | **Restored**, **Deleted**, **Kept**, **Needs inspection**. In `popups/undo-session.ts` make list, aggregate, conditional recovery advice and the [chat reference](../../../reference/cli/chat-session.md) agree. Display failures only where proven. Require independent verification for uncertain effects. |

Use short verb-first task labels in the palette, plain nouns for section titles and one action per hint. At 80 columns front-load “Withdraw …”, “Review …”, “Show …” ahead of shortcuts and flags. Keep visual design terms like “sheet” out of user instructions. Mention **Activity** consistently as a bottom-anchored inspector. Use the reviewed provider display name, a single mode formatter and count-aware messages for 0, 1 and many. No literal `message(s)` or Markdown delimiters in chrome. Keep English copy together inside the CLI. Test synthetic Turkish expansion, dotted and dotless I, CJK, combining marks and emoji through actual display widths. A Turkish data sample is a layout test. Translation parity stays with 2.6.L.

## 10.2 One inventory of settings

[SETTINGS_SECTIONS](../../../../apps/cli/src/config/operator-settings.ts) has ten entries at the planning baseline. Compare the [reference](../../../reference/cli/settings.md) and the registry again at handover. Keep catalog refresh with `catalog` and prompt caching with `requests`. Use the registry for labels, valid direct arguments, availability and Help. Keep the selected section's short ID visible in its heading or detail. A command may target a section by ID. Search also matches its visible title and common task words. Test each ID through both invocation paths and each host.

| ID or action | Target label and destination |
|---|---|
| `models` | **Models & mode**. Retain the Permissions link and route effort through the model owner. |
| `web` | **Web access**. The new navigational section from [unit 7](access.md). |
| Named actions | **Permissions** and **MCP servers** lead to their canonical views without adding another string preference or another slash command. |
| `safeguards` | **Auto & safeguards**. Distinguish global acceptance, available isolation and optional reviewer. |
| `limits` | **Turn limits**. Show pauses, timeouts and their units separately from spend. |
| `delegation` | **Agents & budgets**. State live workers across the tree, depth, [specialist and workflow model choices](worker-choice.md), chat versus per-worker limits, units, and the meaning of zero or absence per field. |
| `context` | **Context & memory**. Outline compaction, instructions, skills, Notes, undo and their independent storage rules. |
| `terminal` | **Terminal & display**. Include [Colours](palette.md) and **Reduce motion** alongside screen, mouse, copy, banner and bell. |
| `requests` | **Requests & data**. Explain cache hints and effects on outbound model requests. Put [Automatic chat titles](chat-titles.md#choice-and-timing) here. Link Web by task without adding a second editor. |
| `catalog` | **Model catalog**. Distinguish the bundled list, retained generation and availability of signed updates. |
| `diagnostics` | **Diagnostics** on Home and between turns in both chats. [Diagnose mode](diagnose-mode.md) covers local recording, folder, timing, retention and support reports. Direct navigation never starts recording. |
| `install` and `maintenance` | **This install** and **Maintenance**, Home only. Include [Chat history](chat-history.md) in Maintenance. Explain this difference beside Help in chat. Never route a typed command to an unrelated row. |

For each editor show **Used now**, **Saved**, **Source**, **When it applies** and **Reset effect** as relevant. A project ceiling, invocation flag, restart requirement or unsupported backend can leave the effective value different. Mark that fact after saving. Use the one-row review in [ADR-0172](../../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md). Preserve the review on clearing values, stale settings refusal and [separate maintenance](../../../decisions/0173-settings-maintenance-keeps-preferences-and-history-separate.md). Reset previews must state colour and motion effects. Do not reset permissions, erase history, archive active records or change credential custody as a side effect of changing display preferences.

## 10.3 Provider, model and budget journeys

1. In [provider setup](../../../../apps/cli/src/home/provider-setup.ts) keep connected and needs-attention rows with readable selected detail, plus Add and Manage. Give setup an honest step or stage name including branches. Distinguish provider catalog, local model server, custom address and imported connection. Follow [ADR-0229](../../../decisions/0229-publish-signed-setup-metadata-on-request.md). Distinguish account refresh from **Signed catalog → Check for updates**, offline import, local verification and pinning. The manual signed setup channel preserves local prices. Scheduled installation and the full pricing seed remain separate. Show the actual active generation and explain any hold.
2. A present environment key that still needs approval leads to **Review source**. A locked keychain says **Unlock the OS keychain, then choose this connection again**. Never direct the user back to the screen they are already in. Preserve the masked private input path. A saved key can still be unchecked. Separate listing models from a potentially paid model test. Preserve a cancelled or uncertain attempt's real outcome and the [paid check recovery](../../../decisions/0211-send-once-and-recover-by-operation-outcome.md).
3. In `popups/models-popup.ts` keep filter, favorite, alias, selection, account and scroll across details and a failed refresh. Show model and connection together for repeated names. Display exact availability, tools, streaming, price basis, effective effort or **Provider default** and scope. Preserve an explicitly chosen off value. The selected row shows what pressing Enter does. Preserve independent choices for this chat, next chat, project inheritance and saving an operator default. Keeping the current choice writes nothing.
4. Before applying to a live chat describe what will survive the model switch, including partial context, active mode, prior approvals, Web/MCP eligibility and pending messages. At completion announce what actually changed. On a connection change invalidate specialist and workflow choices and repeat the isolated reviewer checks in [ADR-0230](../../../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md). Preserve unanswered composer text under unit 2a while clearing reviewer intent tied to the old recipient. On partial failure state which selection remains effective. Preserve a draft or give a specific refusal before switching. Preserve qualified route and pricing checks. Refreshing tools or selecting a model cannot silently raise permissions, resend a previous request or revive stale results. Follow [unit 2](transcript.md) for the transcript boundary.
5. In `popups/mode-popup.ts` retain the one-list design. Show current chat and startup as distinct tags, active effect description under the highlighted row and the next Enter or save effect at the bottom. Enter on a current chat mode keeps it. Saving startup is a separate action. The Home has no current chat. A change into Auto requires current risk acceptance. Never use colour or a checkmark alone to communicate these differences.
6. In `render/tui/chat-projection.ts` and settings resolve the actual budget owner. A chat preference can point to `/settings delegation`. Identify any lower project or session maximum and whether a new chat is necessary. A turn ceiling belongs in `/settings limits`. Account credit, a model route hold and an external service quota are separate remedies. Do not suggest increasing the wrong configuration layer or that raising a cap will restart work. Show **Usage unconfirmed** when appropriate.
7. On removal default to Keep. Review the exact connection, current references, effect on defaults and keys, and what will be retained. Distinguish disabling from deletion and loss of a stored key from an environment key that still exists. A partial failure reports cleanup state. Reconnecting is a new setup, with no false undo.

## 10.4 · Usage and budgets

Follow [the usage plan](usage-and-budgets.md) for reconciliation, token-first
reporting and independent limits. Keep a local budget distinct from the
provider allowance, context window, effort and maximum output. Keep exact
approval amounts visible even when human estimates use short notation.

## 10.5 · Chat history

Follow [the history plan](chat-history.md) for Home-only removal, individual
restoration and preservation of existing archives. Require storage evidence
before presenting a destructive action.

## 10.6 · Diagnose mode

Use [the support journey](diagnose-mode.md) for `/settings diagnostics` and the searchable Settings row. Keep **Run local checks** under This install. Distinguish `/doctor`, account or model tests and `relavium logs` from local recording in labels and help. A configuration reset cannot start recording, restore withdrawn consent or remove saved logs. Give the sharing warning priority over secondary detail. Preserve the draft and return to the invoking row.

## 10.7 · Chat titles

Keep local editing available independently of model access. Open a
[dedicated consent flow](chat-titles.md#choice-and-timing) from Requests.
`Enter` reviews. A fresh guarded `Ctrl+Y` enables for new chats on the
shown connection. Keep title withdrawal and title reset available even
when the provider is unavailable. This authority is separate from TOML
preferences and their bulk reset. Recheck with a second CLI and preserve
saved names under [Q30–Q33](verification.md#title-review-controls).

## Verification

- [ ] Test [Q18–Q19](verification.md#repeatable-integration-journeys) through Home and both chats. Verify direct navigation, search, Off, start, saved and paused states, stop and local report review. Check the [feature manual and website update](manuals.md#after-diagnose-mode).
- [ ] Exercise an empty, healthy, incomplete, stale, unreadable and withdrawn catalog. Separate **Retry local read** and **Open diagnostics** from remote refresh. Confirm navigation and cancellation send no requests. Check keyless, environment, locked, replaced and removed connections in each eligible host.
- [ ] From a chat with a queue, attachment, live permission and partial model costs, compare open, keep, change, fail and reopen across all four modes. Check actual effective scope, model and effort before and after. Match Home status, `/doctor`, the chat footer and settings where they share evidence.
- [ ] Extend the operator settings, provider setup, model selection, undo, mode and history tests. Verify a stale review, reset, interruption after publication and archive/restore with an unrelated project. Cross-check each displayed remedy against actual command availability and its effects in the current host. Keep the [MVP-9 operating trial](../mvp-9/qualification-2026-12-13.md) separate.
- [ ] Compare the help inventory, section arguments, actual emitted words, screenshots and the [provider reference](../../../reference/cli/provider-and-model-management.md) on the same revision. Preserve the conditional timing of model and network changes.
