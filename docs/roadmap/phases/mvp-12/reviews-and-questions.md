# MVP-12 unit 6 — Read the evidence and answer safely

> [Development results](results.md#entry-decisions-and-shell) · Plan for [MVP-12](../mvp-12.md). Drawing examples show intended behaviour. Apply full D64 review and a separate security sitting to each change in input handling, confirmation or disclosure.

A person waiting at a [gate](../../../glossary.md) must be able to identify what happens next, inspect the evidence and leave without making an unintended decision. Keep the existing [sheet](../../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [popup](../../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) and [approval](../../../reference/cli/command-permissions.md) owners. Unit 1 supplies measured geometry, editable native fields and the common legend painter. Unit 2 supplies the transcript and interrupts. All code paths below are relative to `apps/cli/src`.

## 6.1 Make the decision legible

U03 V-01, V-03, V-07 to V-09, V-16. U04 U-05, U-06, U-09, U-10, U-12. U05 T-01, T-25. U06 A-02, A-07. U07 DS-01, DS-07. S04, S07, S08, S10 P1-6, P1-9 and P3-4.

```text
  Approval needed · Ask mode                       waiting 0:12
  Write report.md
  Creates one file here. Undo depends on the saved copy.
  + 18 lines                                      [v] full diff

  [Ctrl+Y] Allow once         [Ctrl+G] Review access for this chat
  [Ctrl+N] Deny  [Ctrl+R] Deny + reason  Esc / [Ctrl+C] stop turn
```

This example assumes a fully disclosed, eligible write. Derive every control from the current policy and the action the reducer will accept. Give the title the verb and exact target first, then scope, consequences, reason, any extra review and the relevant undo or withdrawal route. File undo is conditional on actual recovery evidence. A command has no general undo. Removing an allowance cannot retract a request already sent or reverse remote effects. Avoid a blanket reversible or irreversible claim about an unknown external tool.

| Decision | Primary words | Negative or leaving action |
|---|---|---|
| Tool, process or network authority | Allow once, or review the named broader scope | Deny, Deny with reason where supported. Say whether the model may continue. |
| Hosted local MCP start with stored consent | Allow and remember on this machine | Deny and start nothing. Name the withdrawal route in unit 8. Never imply a one-run lifetime for a stored choice. |
| Read instructions or skill guidance | Approve this text, or Approve changed text | Skip for this chat. State that no command permission is granted. |
| Human approval or review gate | Approve | Reject continues the workflow along its authored path. Escape leaves it pending. |
| Input gate | Send value | Reject continues the workflow. Escape leaves it pending. |
| Budget gate | Approve the exact displayed allowance when eligible | Abort the run. Keep abort available with an unpriceable or legacy allowance. |
| [Model choices](worker-choice.md) | Share options only, or allow the displayed recipients for this task or chat | Keep current choices. Distinguish metadata from project data, efforts, return path, expiry, withdrawal and charges. |
| [Dynamic workflow](dynamic-workflows.md) | Review the proposed change, new attempt or partial coverage | Keep the plan or stop. Name the task, revision, scope, missing evidence and additional cost. An answer to a question authorizes none of these actions. |
| [Chat history](chat-history.md) | Move the reviewed chat count to Deleted chats, or restore that count | Keep. Display project, retention, exclusions and the precise action. No effect until a fresh guarded confirmation. |
| Turn checkpoint | Continue | Stop here. Separate stopping this turn from leaving the chat. |
| Start, write or delete | Start run, Create file, Export, Delete, Withdraw, as applicable | Do not run, Keep, Skip, Back or Close according to the real result. Name loss in the exit guard. |
| Agent question | Send answer or Continue to review | Skip all where supported. An agent's question never grants tool access. |

**Order and fit.** Use the shared role spans in `render/tui/tool-review-card.ts`, `question-card-view.tsx`, `run-card-view.tsx`, `checkpoint-card-view.tsx`, `instruction-consent-view.tsx`, the exit guard in `home-view.tsx` and the native consent flows. Keep affirmative and negative options in distinct positions, with explicit verbs at full contrast. A coloured Allow key expresses its role, never a recommended default. Use a strong text label and spacing in monochrome. Keep the heavy rule, inert wait clock, host gutter and explicit exit last. Inline announces arrival exactly once without persisting another chat event.

At 80×24 allow up to 12 rows for a docked question. Reserve the title, visible target or omission reason, both key lines and at least one real content row before optional text. Aim for nine transcript rows and retain the existing eight-row minimum. Home run cards keep the body slot. If mandatory evidence cannot fit, state why Allow is unavailable and route to measured review. Never trim a required warning to fit an affirmative key. Keep every mandatory disclosure accessible before enabling the action. Fit whole key and verb pairs with the legend helpers, including **Ctrl+C stops the turn** on the approval. Keep a readable alternative on overflow. Inspect the narrowest permitted frames and the longest permitted grant scope.

Preserve the full-view media and diff alignment, search and reveal controls. Keep the measured 80×24 inspection viewport, cap wide inspections at 132 columns and use the narrower read-only detail measure where applicable. Recompute required pages from actual content width after padding. A resize, target change, content change or hidden disclosure invalidates the affected review. Establish new measured evidence before answering. Escape from full view returns to the still-pending card. Keep `b` as a back alias in Help, removing duplicate visible navigation only when the actions agree. Explain any active search's first Escape separately.

**Timing.** Keep Ctrl+G then guarded Enter where a broader grant actually exists. A second Ctrl+G could be key repeat. Reusing Ctrl+Y would give the same chord a second, wider meaning. Explain “Review access for this chat” on the first row and name the exact scope again above **Enter confirm**. No ordinary Enter alone grants permission. While input is locked, show **Wait for the keys to unlock** or **Review required** according to the real cause, without a fabricated countdown. If an early or late Enter disarms the question, say **Nothing allowed. Press Ctrl+G again, then wait before Enter.** Use the correct initiating key for each other two-step action. Keep current quiet periods, lockouts, acknowledgement, typeahead rejection, refusal availability and wait-clock isolation. A refused confirmation must never be queued or converted into a fresh grant.

## 6.2 Read earlier messages during a decision

U04 U-04, U-09 and UX-C04. Today `render/tui/overlay-flags.ts`, `chat-ink.tsx` and `chat-store.ts` reserve input while a question is open. Preserve exclusive ownership. Add a read-only navigation branch inside the decision owner in both chat hosts.

1. While a normal approval, agent question or checkpoint is visible, route Page Up, Page Down and a wheel over the transcript to the transcript viewport. Wheel input on a card never activates it. Selection, link opening, composer edits, queue actions and independent popups behind the decision remain unavailable.
2. Keep the card in place. Show **Reading earlier messages · End returns to latest** when the owner can use End. In a text field where End edits the line, advertise **Page Down to latest** instead. Preserve a logical row anchor under arriving output. Escape and Ctrl+C retain the advertised card behaviour even when scrolled.
3. An inspection, preview, filtered list or reader owning its own paging keeps that paging. Return to the same transcript offset after leaving inspection. Never let one scroll clear a lock, count as evidence for an undisplayed page or submit a field. Disarm a broader confirmation on navigation per its existing foreign-key policy. Do not restart the wait clock to represent a scroll.
4. Inline relies on native scrollback for earlier committed messages. Keep the live region bounded. Do not capture terminal scrollback keys that the host cannot service. After the decision return to the live end if previously following, otherwise preserve the reading position with a new-content cue.

Test a long transcript with a pending decision, both hosts, keyboard-only and with mouse enabled and disabled. Assert the offset changes, card target and identity stay pinned, no decision is emitted and the pending work remains intact. Run the same exercise with a child question, an open reason field, an inspection page, masked evidence, a reflow and a late arrival.

## 6.3 Complete a parked input gate on Home

U02 IA-05, U04 U-01, U-02, U-07, U-11, U09 J-01 and UX-C03. [ADR-0139 §4](../../../decisions/0139-a-workflow-run-is-hosted-inside-the-home.md) already calls for the field and explicitly deferred it in the implementation notes. `render/tui/run-card-model.ts` currently translates only approve or reject. `home/run-gates.ts` already knows which decisions the selected gate accepts.

```text
  Input needed                                         waiting
  release-notes · Destination
  | Which region should receive the report?
  This value is saved with the run. Do not enter secrets.

  > eu-west

  Enter send value     [Ctrl+N] Reject and continue     Esc leave
```

- Keep the gate list selectable. An explicit entry action on the selected input gate focuses the shared bounded editor. The opening Enter cannot also send. Identify the run, node, gate, authored message, deadline and timeout behaviour. Sanitize and separate author content from host instructions. If it does not fit, offer a full read before sending.
- Use the existing interactive raw-string semantics for a gate value, including numeric-looking text. Label this as text. The shell flag's JSON parsing remains specific to that flag. Document a single bounded input length in the [Home reference](../../../reference/cli/home.md#the-gate-card) before landing, using the strictest existing compatible field and payload limit. Reject empty, invalid or over-limit entries with one clear correction without truncating or sending them. Test the limit and one beyond it.
- Gate answers become **durable payloads** under [the gate contract](../../../reference/cli/commands.md#relavium-gate). Never invite a secret or imply a masked gate answer stays private. Keep real workflow secret re-entry on its existing separate masked channel. No gate text in Home recall, chat, notices, debug output or unrelated history. Preserve the expected authorized event and output.
- Submit only an explicit guarded Enter on the current measured field. A paste can edit where permitted and cannot submit. Reject remains Ctrl+N, including when text exists. Escape and Ctrl+C leave without a decision. Bind the editor to the observed run, gate, node, question, type and expiry. Discard a stale buffer when the gate disappears or changes, without applying it to its successor. Keep parallel gates independent.
- Reuse the existing hosted resume path, decision validation, lease checks, frozen prices, MCP and secret re-supply. After an overdue response, a concurrent decision or lost ownership, report what was verified, refresh and never resend automatically. A re-park must display the actual next gate. Do not substitute a shell prompt in a captured terminal.
- In `home/run-launch.ts` restore ordinary inputs for revisited fields of the same workflow revision. Clearing an optional field must remove its former value. Keep secret values out of the reducer and wipe the old secret on return to its field under the existing launch policy. Explain re-entry. On picker change, cancel, permission loss, source change or close, forget the form. Rebuild the final preview before start. Preserve the caller row when returning from a flow opened in `/workflows`.

## 6.4 Correct the words on agent questions

S04 and S10 P1-9. In `render/tui/question-card-model.ts`, `advance` submits immediately for one question. Derive the hint from the same state transition in `question-card.ts`. Avoid replacing every “choose” with “send” blindly.

| Focus | Behaviour to name |
|---|---|
| Single choice, one question | Enter sends. A valid digit that sends deserves the same warning. |
| Single choice, several questions | Enter continues. Keep navigation, unfinished-answer checks and the final Review tab. |
| Multi-select | Space toggles. Enter confirms the group and either sends or continues. Explain empty selections. |
| Own answer row or editor | Distinguish opening the field, saving an extra multi-select answer, sending text, continuing and clearing empty text. Escape in the field backs out to the question. |
| Review | Show exactly what will be sent. Explain how to fix a missing answer. |

Preserve the existing “Question from the agent · not an approval” label, per-line gutter and treatment of model text, including questions relayed by workers. Exercise Ctrl+S on terminals with flow control, Ctrl+Q, Option/AltGr, IME, paste, held digits and Enter. Where a shortcut is unavailable provide a discoverable keyboard route that does not turn ordinary typing into a decision.

## 6.5 Explain and withdraw remembered consent

S12 in full, S10 P1-13 and P2-10. Apply the [instruction](../../../reference/cli/instruction-files.md), [skill](../../../reference/cli/skills.md) and [Notes](../../../reference/cli/notes.md) rules without creating another store.

1. In `render/tui/instruction-consent-card.ts` derive the title from the actual sources. Use “Read these instructions?” for mixed layers. Label each source as project, local override, nested, explicit file, included text, global or skill, as supported by its provenance. Account for global files already loaded separately. An included file can require consent even where its parent does not. Do not add a global-only question just to show counts.
2. Retain “Files give advice to this chat. They grant no permissions.” Explain that a fingerprint is saved locally, why changes can trigger another review and **Withdraw later · /context then [t]**. Include the correct operator-relative log location in details, normally `~/.relavium/instruction-consent.ndjson`. Show counts for approved, loaded by ownership, pending, changed and omitted only when known. Distinguish catalog summaries, on-demand text and estimated versus actually included tokens. Preserve grouped all-or-nothing consent.
3. Reserve room for **Review details before approving** even at maximum density. Move optional rows into the existing paged preview, preserving required-page coverage, link destinations, changed lines, code-point warnings such as `<U+XXXX>`, sanitization and inert key labels. Approval stays unavailable until all required evidence is visible. Never clip an important reason into silence.
4. `chat/instruction-session.ts` must tell the person when saved approvals were unreadable, a write failed or the log was full. Explain whether guidance applied now, whether it can be remembered and why another prompt may appear. Offer a read-only check in `/context` and a documented recovery path. Do not delete, truncate or silently replace the log. If unavailable, report uncertainty instead of claiming persistence.
5. Reuse `popups/context-session.ts` withdrawal in `popups/skills-session.ts`. In an eligible live skill detail, **[t] Withdraw approval** opens the same scoped confirmation. Show the source, active-use implications and next-use result. Enter confirms only after review, Escape keeps. Revalidate the subject and refresh both lists after success. Distinguish **[d] Stop using** from withdrawing permission for future use. A read-only Home view gives the chat route, never a dead key. For `/init`, disclose automatic approval only when the generated file was actually approved and name its withdrawal route.
6. Keep Notes evidence, scope and secret refusal. Reconcile the capitalization of **From your words**, global-effect punctuation, Inbox dismissal, move and delete results in `popups/notes-session.ts` with the reference. Make persistence, machine scope and withdrawal visible on MCP consent, and global scope and activation timing visible for web permissions. Units 7 and 8 own the destination screens. No consent is inferred from another family.

## Completion evidence

- [ ] Extend tool review and frame tests, question transitions, gate model, deadline races, launch-back tests, consent and skill session tests. Record real actions as well as visible text. Verify positive and negative paths for every row, cancellation, repeat, stale frame, resize, disconnection and unreadable storage. Include unrecoverable errors without changing exit ownership.
- [ ] Exercise alternate screen, inline, monochrome and accessible reading order. Demonstrate one person can read prior context, return to a still-pending decision, decline, then complete an input gate without another terminal. At least four of five participants should correctly name the target and effect after three seconds on a normal card. Require zero unintended answers. Record the participant results separately from these targets.
- [ ] Update the [surface language](../../../reference/cli/surface-language.md), Home, [chat](../../../reference/cli/chat-session.md), instructions, skills and Notes references with the delivered behaviour. Verify the official review and withdrawal routes in both directions. Record separate review evidence before claiming completion.
