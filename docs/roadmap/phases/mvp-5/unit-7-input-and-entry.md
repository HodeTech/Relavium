# MVP-5 unit 7 — Input and entry

> Status: **Passed local acceptance on `development` on 2026-12-02.** The [acceptance record](implementation-log.md#u7-local-acceptance) describes the terminal key decision, independent reviews and measurements.

Unit 7 delivers type-ahead in both interactive chat hosts, invocation-only model selection and one-shot print mode. It is **one review increment** after [Unit 8](unit-8-os-confinement.md), before [Unit 9](unit-9-reviewer.md), and depends on [Unit 3](unit-3-instruction-files.md) for headless instruction loading. It follows D71, D85, D87 and D95 in the [MVP-5 plan](../mvp-5.md).

- [ADR-0157](../../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md) decides the queue. [Chat session](../../../reference/cli/chat-session.md) owns its keys, display and behavior. [Surface language](../../../reference/cli/surface-language.md) owns the visual grammar.
- [Commands](../../../reference/cli/commands.md#relavium-chat-model-provider-one-shot) owns option grammar, messages, output and exit codes under [ADR-0110](../../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md).
- D64 rigor applies. Run two fresh cumulative reviews and a separate security sitting, with confirmed fixes committed before close-out.

[ADR-0170](../../../decisions/0170-waiting-messages-form-one-follow-up-turn.md) sends waiting messages as one follow-up turn and retains focused removal. The [current session contract](../../../reference/cli/chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs) owns the behavior after that follow-up.

## 1. Goal and scope

While the agent works, a person can compose and deliberately queue the next message. Pending content is visible, recoverable into the editor and kept in memory. An owned sheet or popup retains its existing keyboard priority. The Home landing has no queue. The Home-hosted conversation uses the same queue as standalone chat.

A fresh built-in chat can select an available model and provider for one invocation. A one-shot chat runs one literal prompt in read-only headless mode, emits a final reply or the established session event stream, and persists as a normal chat. Plain and JSON REPLs keep their current behavior. Saved conversations use the existing, disclosed reseat. Root-level options, durable queues, injection into a running turn, interactive approval in print mode and optional persistence are outside this unit.

## 2. What the user sees

The strip belongs to the composer. It uses one title and up to three compact preview rows, with the first item, a count of hidden items and the last item for longer queues. Blank host glyphs before sanitizing inline text. Measure and truncate with the existing frame utilities, preserve the prompt and legends on a narrow frame and omit the strip when a sheet replaces the prompt. There is no queue timer. The existing working clock continues.

A paused, idle queue offers manual send only while the draft is empty. Submitting a new idle draft keeps the waiting queue paused. An unarmed idle interrupt clears the draft first, discards a paused queue on an empty draft, then arms exit on the next press. An already armed second press retains [ADR-0115](../../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md)'s exit behavior, including when a draft or queue has since become visible. The exit hint names any pending messages that will be lost. Clear and resume give the discarded count. Reseat keeps the queue paused and discloses the destination provider and model. Only a deliberate send after reseat may carry the retained payload to that destination.

A queued chain uses the selected mode. In auto mode it can continue without asking for actions the current policy already allows. The mode chooser and queue hint disclose this behavior and its risk. Existing grants, card guards and decisions apply per call.

## 3. Technical design

### 3.1 Module map

Keep queue transitions in a fenced pure data module. Share release and attachment handling across the Ink chat and Home controller. Keep the active session as the owner of turn evidence. Route all user input through the existing review owner first. Keep the terminal-only UI separate from chat entry resolution and the print driver. Use existing session owners, persister, command descriptors, catalogue rows and tool admission.

### 3.2 The queue

Bound it to eight messages, 64 KiB of UTF-8 per message and 256 KiB total, including retained attachment fields and up to 20 attachments across all items. A release in progress counts against the same bounds. Take-back restores the newest waiting item and its own references only into an empty draft. Refusals leave the draft intact. While busy, a plain draft can be queued. Slash commands and shell escapes remain idle-only even when attachments are pending. Trim for validation without losing the original draft or its selected marker provenance. Preserve the existing picker Enter guard and invalidate stale picker generations when taking ownership of a draft.

Retain only selected file references with their authority and canonical touch. Typed markers stay literal. A command output attachment retains its bounded in-memory text. Recheck each retained file using the existing `MentionReader.read` at release under that invocation's admitted read root. Require the verified canonical touch to match. `buildOutbound` only frames verified bytes and compact display. A refused read, changed identity or superseded submission sends nothing, preserves all items and pauses the queue. No queue text, command output or reference goes to an event, transcript, receipt, input history, export, copy or disk before release. The eventual submission goes through the existing send and persistence path.

Release uses a single event tied to the latest turn, consumed synchronously before attachment expansion. A clean `session:turn_completed` has `stopReason: 'stop'`, no error and no interruption. [ADR-0170](../../../decisions/0170-waiting-messages-form-one-follow-up-turn.md) also accepts the matching settlement after a plain composer `Esc` stopped a model turn with messages waiting. Other aborts, length, content filter, denied, checkpoint stop, failure and an absent completion cannot advance the queue. An unrelated shell operation or compaction does not create a clean-turn event. Their stop or failure pauses and invalidates an outstanding event. Block release while a turn, shell, compaction, submission or conflicting input owner is active, or the session is stopping. Recheck owner and session identity after asynchronous reads. New work invalidates stale authority.

A release claims all waiting messages and preserves their individual attachment and Notes boundaries. Deliberate empty idle resume sends the same group and keeps it paused if expansion or admission fails. A new draft typed during work goes behind existing messages. `Ctrl+C` stops and pauses. Enter delivered while the old turn is still stopping cannot serve as idle resume.

### 3.3 The evidence rules and the guard table

The [approval contract](../../../reference/cli/chat-session.md#mvp-3-interaction-contract) owns constants and clock origins. For both hosts record each typed key and every paste before deciding whether a review, overlay, native prompt, picker or composer consumes it. A programmatic release is never key evidence. The approval timing values and full-view acknowledgement stay pinned. Closing or rejecting a card without stopping the turn follows its current owner semantics. On stopping actions, pause synchronously before resolving the card or signalling abort. Full view and text field Esc retain their existing step-back behavior. While an owner is active the composer receives neither keys nor pastes.

The test corpus uses injected time and representative intervals of 300, 200 and 130 ms per key. Exercise input before and during ownership changes, repeat, honest editor paste, deliberate question answers, queued release opening a sheet and interrupt while a sheet is open. Keep the exact boundary and frame tests for dwell, quiet gap, foreign input, lockout, confirmation, question settle, picker Enter and the interrupt arm. Historical ADR evidence is context, not a result of this unit's corpus.

### 3.4 The agent's question card waits out the typing that came before it

A question takes the last foreign input as its starting evidence. During the quiet window, dropped keys and pastes extend that window. Display the wait hint; do not add a repaint timer. Once clear, the frame acknowledgement and existing 250 ms floor still apply. Paste can enter only an explicitly opened own-answer field and cannot submit it. Esc keeps the existing field step-back and Ctrl+C keeps the existing interrupt. Both reach the owner during the typing wait.

### 3.5 The steer key and the key-capture spike

The keyboard decision records terminal bytes, terminal-owned shortcuts and parsed key flags separately. Check the installed Ink parser and genuine available terminal paths for Enter, Alt+Enter, Alt+Up, Alt+S, F2, Ctrl+Enter and separately delivered Esc then Enter. Prefer evidence on tmux, iTerm2, VS Code and Windows Terminal, including relevant Option-as-Meta settings. A fixture or PTY confirms only the path it actually exercises. A chord ambiguous with Esc followed by Enter is unsafe for a destructive steer. Use the approved cut line if no defensible steer is available. Preserve a documented, deliberate take-back fallback when Alt+Up is unavailable. Each advertised key is tested in its live state.

### 3.6 `chat --model` and `--provider`

Add two-sided descriptor conflicts with `--agent` and `--continue`. Keep projection in versioned discovery and preserve the frozen legacy manifest. Validate missing and blank values, unknown providers and conflicts before opening a session store, reading credential values, connecting MCP or making a provider request.

Resolve catalogue membership offline using the same committed, operator and locally cached sources and precedence as the picker. Keep provider-qualified identities so the picker projection's collapse of duplicate model IDs does not erase a cross-provider match. Use the existing built-in starter table for a provider-only choice. After membership checks, consult the existing key-availability contract for the offered providers. Distinguish no listing, no usable provider, one usable provider and ambiguity. A known single provider without a key uses the existing surface-specific remedy. The selected pair replaces the configured pair for this invocation. No network catalogue refresh, config write or arbitrary custom model ID is required.

### 3.7 `chat -p`

Compute one noninteractive fact and use it for setup, session building, instructions, notices, approval callbacks and output. Print must never mount Ink or ask for input to approve an operation. An argument prompt leaves stdin untouched. A dash requests stdin to EOF, bounded to 1 MiB before UTF-8 decoding can grow the retained prompt. Distinguish blank argument, empty stdin and exceeded bound. Preserve cancellation and clean up the read. Send only the literal prompt, without REPL parsing.

Reuse the session lifetime and persistence but keep chat mode at `ask`. Hide governed tools, `ask_user` and Notes tools and refuse a forced unavailable call through existing admission. Disable all configured and explicit MCP connections. Reject an agent-declared stdio server during preflight, even when previously approved. Apply the established headless exact-hash rules and instruction flag precedence, signals and ceilings. Quiet keeps skipped-source notices. No user preference or consent ledger write follows a print run.

Text emits only the sanitized final assistant reply after the turn, once. Intermediate prose before a tool call does not become a final reply. Verbose diagnostics and the existing cost-coverage terms go through sanitized stderr. Include full session ID in the text footer. JSON uses only the established events and existing termination event once the session has started, with preflight errors on stderr. Classify retained turn-limit or denied interruptions as failures; an ordinary model reply declining a requested action is still a reply. Keep the normal history and resume path. The canonical [output and exit codes](../../../reference/cli/commands.md#exit-codes) govern.

### 3.8 Configuration, events, schemas

This unit uses existing configuration, events, schemas and database tables. Queue limits are constants.

## 4. Security

The separate D64 sitting covers both input owners, foreground and dropped paste evidence, unchanged approval floors, card-local editable fields, timed and synchronous stop paths, manual release and clean-turn attribution, authority on attachment reread and the absence of pre-release side effects. Review display sanitation, reseat routing, offline model validation, input budgets, MCP preflight, headless tool admission and durable output separately. Treat a terminal-dependent shortcut as a user input source only when there is evidence for its actual behavior.

## 5. Performance

| Path | Target | Evidence |
|---|---|---|
| Busy input | 1 ms p95 for reduction, application and draw | 5,000 keys with a scripted streaming provider |
| Strip | at most four rows, event-driven content | idle output and frame tests in both hosts |
| Streaming | throughput within baseline noise | matched runs with and without a typist |
| First chat paint | at most 10 ms p95 additional | paired harness paint phases |
| Print first request | no added setup work beyond deliberate bounded prompt read and requested offline catalogue selection | profile phases and observe no TUI mount; existing static imports are permitted |
| Print output and queue | one reply; bound pending messages and input | long reply, byte boundaries, no duplicated reply |

Wall-clock targets are acceptance measurements, not test-runner assertions.

## 6. Test plan

| Area | Evidence |
|---|---|
| Reducer and both interactive hosts | bounds, attachment ownership and failure, single-use release, full/paused/empty draft routes, stops versus clean completion, late asynchronous work, shell, compaction and overlays, reseat, lifecycle, memory only |
| Input timing | existing unchanged floors, real store and both host timelines, accepted and dropped input, question-field editing and stop, Enter repeats, key acknowledgement, paste gate and no programmatic evidence |
| Drawing and help | 80×24 and 100×30, inline and alternate buffers, color and no color, lower floor, display sanitization and slot budgets; live keys, legend goldens and surface matrix |
| Entry | descriptor/dispatch drift, frozen manifest, conflicts, offline catalogue, provider collision/key matrix, unchanged config, no side effect on refused input |
| Print | argv and stdin, TTY and redirect, JSON events, truncation and denial exits, quiet/verbose errors, literal prompt, no interactive setup, read-only tools, no MCP, instruction policy, output failure, persistence and resume through the real entry point |
| Evidence quality | private-copy mutations for premature release, stop ordering, stripped or late evidence, dropped owner gate, stale provenance, delimiter-only paste, no stdin bound, unwanted stdin read, side effects before validation and an ineffective print admission floor |

Rerun the existing approval, question, interrupt, frame and wait-clock pins. Update existing pins only where the revised contract changes their expected state. Run the local implementation gate and coverage against a settled tree. Record measured outcomes and test selection in the implementation log.

## 7. Work steps

1. Accept the design and resolve terminal evidence for the offered shortcuts without blocking implementation of independent paths.
2. Implement the shared queue, two interactive hosts, display and question wait. Implement flagged selection and print against the normal chat entry. Keep this work in one review increment.
3. Run the focused acceptance cases and budgets, then the full gate. Commit the implementation.
4. Run two fresh independent review rounds, committing verified fixes between rounds. Run the separate security sitting and settle the acceptance log and references before Unit 9.

## 8. Acceptance criteria

The criteria in sections 2–6 hold on both interactive hosts and on built CLI entry paths. Approval timing and existing plain/JSON outputs retain their floor. The log records the terminal choice, measurement evidence, the acceptance gate, both reviews and the separate sitting. No blocker, high or medium finding remains open.

## 9. Risks and open decisions

The review incorporated owner ordering, stale release, selected-file provenance, owned question paste, Ctrl+C priority, auto chaining disclosure, catalogue collisions, TTY setup, disabled MCP, literal sends, incomplete turns and bounded input. The existing second-interrupt exit behavior and user-selected mode are preserved. The [initial terminal evidence](implementation-log.md#u7-terminal-key-evidence) selected `↑` for take-back and a separate-key correction route. [ADR-0169](../../../decisions/0169-queued-messages-have-deliberate-next-actions.md) made a plain composer `Esc` sufficient to advance waiting messages after settlement. [ADR-0170](../../../decisions/0170-waiting-messages-form-one-follow-up-turn.md) then defined a single follow-up turn. A crash still loses pending messages. Print runs consume the existing history retention budget.

## 10. Documentation to update on landing

Set the observed shortcut, status and acceptance evidence in the [implementation log](implementation-log.md), and reconcile [chat session](../../../reference/cli/chat-session.md), [commands](../../../reference/cli/commands.md), [surface language](../../../reference/cli/surface-language.md), [accessibility](../../../reference/cli/accessibility.md), [Home](../../../reference/cli/home.md) and the roadmap. The reference pages own user-facing behavior and diagnostics.
