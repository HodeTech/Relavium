# MVP-12 unit 2 — Read a turn and keep unsent work

> [Development results](results.md#entry-decisions-and-shell) · Plan dated 2026-12-14 · [Phase](../mvp-12.md) · [Terminal rules](visual-system.md) · [Activity](delegation.md) · [Recovery](recovery.md)

Start with the [chat](../../../reference/cli/chat-session.md) in both the
Home and `relavium chat`. Apply the same rules to live, settled and resumed
display wherever the evidence still exists. An operator should be able to
stop a reply, keep a draft, inspect an exception and understand what a model
switch will carry forward. This unit changes the CLI projection and keyboard
experience. It creates no new retention of unsent text or tool results.

## Evidence and corrections

The typography Markdown and its HTML presentation contain the same F1–F18
findings. They count as one review. The following checks use `development`
at `e30679342`. Paths below are under
[apps/cli/src](../../../../apps/cli/src/) and unqualified renderer names
are under `render/tui/`.

| Report | What the implementation supports | Action |
| --- | --- | --- |
| Typography F7, U03 V-04, U07 DS-08, S03 and S08 | In [ContentColumn](../../../../apps/cli/src/render/tui/chat-ink.tsx) an omitted budget selects `grid.text`. It is 74 at 80 columns, while the prompt editor and rule use 68. The reported 76-cell line fits the current 82-column box. The claimed automatic wrap at 82–87 does not follow from the code. | Fix the uneven right edge. Refit the model and view together and add the exact reported fixture with warnings. Existing status tests already sweep 20–200 columns. |
| S03 §2 and S10 P0-2 | Inline lacks a viewport so `liveRegionRows` is unbounded there. The Markdown branch alone can request 24 rows. The installed Ink clear logic considers overflow, leaving a full frame and unmount. | Test a scrollback sentinel during growth, shrink and teardown. Primary-buffer loss is a risk to reproduce. No observed session database loss is implied. |
| S03 §§4–5, S07 §3, U09 J-10 | The clipboard writer confirms a local write. The inline transcript after a model switch can exclude earlier static rows. Tool grouping currently runs only when the viewport supplies expansion state. | Change the copy promise, disclose the view boundary and give both renderers a keyboard inspection route. |
| S03 §5 and U05 T-06 | A second keyboard interrupt in a chat reaches the session-ending path. The process signal handlers are distinct. `commands/chat.ts` already has a `lastSavedSessionId` path after terminal restoration. | Test when the existing receipt is emitted. Never infer exit 130 from a raw key or print duplicate resume advice. |
| U04 U-03/08/10, U09 J-05/06, U02 IA-12, U05 T-15/29 | [pressInterrupt](../../../../apps/cli/src/render/tui/interrupt-keymap.ts) can clear an idle draft or paused queue immediately. Home uses a different branch. The armed second press has priority. | Introduce an explicit discard decision while idle. Keep the distinct live stop, exit and recovery rules below. |

## 2a. Stop, discard and leave

Implement this first. Extend the single interrupt reducer, with both
`chat-ink.tsx` and `home-controller.ts` carrying out the result. Derive help
and actual hints from the same states. Review the affected clauses of
[ADR-0115](../../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md),
[ADR-0157](../../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md)
and [ADR-0170](../../../decisions/0170-waiting-messages-form-one-follow-up-turn.md)
before changing the current behaviour.

| Keyboard owner and state | Result to implement | What the person sees |
| --- | --- | --- |
| Idle composer with text or attachments, including Home | First unarmed Ctrl+C or Escape with pending attachments on the bare Home or idle chat composer opens a guarded discard decision for **this draft and its attachments**. Leave any waiting messages intact. No arming. | `Discard this draft and 2 attachments?` and, if applicable, `3 waiting messages will stay paused.` |
| Empty idle composer with a paused queue | First unarmed Ctrl+C opens the discard decision for the waiting group. Keep the existing Up recall and Ctrl+X then q management route for individual messages. | `Discard 3 waiting messages and their attachments?` |
| Discard decision | Keep is the default. Esc, Ctrl+C or Ctrl+N returns unchanged. Enter, pasted answers, held keys and a repeated interrupt never discard. Only a fresh, guarded Ctrl+Y commits to the visible scope. Stay in place and disarm after either outcome. | `[Ctrl+Y] Discard draft · [Ctrl+N] Keep · Esc keep` with a count or scope appropriate to the selected action |
| Empty idle chat or loaded Home with nothing to discard | Retain the two-press exit window and disarm on other input or expiry. Name the actual destination. | `[Ctrl+C] again to return Home` in hosted chat, or `[Ctrl+C] again to exit` elsewhere |
| Active composer with a running turn | Plain Esc stops and continues eligible waiting work after settlement. While preparing the group, Esc pauses instead. Ctrl+C stops and pauses, retaining the draft. A second armed Ctrl+C inside two seconds still ends the chat. | Name both consequences before the stop. On arming show `[Ctrl+C] again to exit · lose draft + 3 waiting` or the corresponding Home destination. Omit absent items. |
| Card, inspection, search, popup or picker | Keep the owning surface's stop, reject and step-back rules. Cancel any latent discard intent on ownership change. No key falls through to the composer. | State the real consequence of Esc and Ctrl+C for that owner. |
| Home building the first chat | Preserve the existing single interrupt during startup. Preserve the running-workflow exit guard if applicable. | `Starting chat · [Ctrl+C] leaves Relavium`, with an unsent-loss warning when relevant |
| Deliberate navigation that will discard work | Before an interactive `/exit`, `/cancel`, `/clear`, session replacement or a supported Ctrl+D exit loses other unsent work, disclose counts and destination in the same confirmation as the requested action. Exclude the command itself. | `End this chat and discard 3 waiting messages?` or `Start a new chat and discard 1 waiting message?` |

- Preserve the [queue rules](../../../reference/cli/surface-language.md#8-glyphs-and-keys)
  for an eligible stop, manual release, a paused queue and in-flight file
  rechecks. A draft cannot become a submit as a result of leaving a sheet.
  Check the unarmed case after the two-second window expires. The deliberate
  armed exit and abrupt process termination can still lose in-memory work.
  Explain that limit in help. Do not copy unsent text or handles to command
  history, the file undo index or storage as a recovery shortcut.
- Count the actual draft, attachment selections and egress state at the
  moment of the decision. Bind the answer to the current session, editor
  revision, queue objects and intended destination. Recheck before commit.
  A changed queue, pending delivery, owner change, resize or new attachment
  invalidates the displayed choice. Keep text, cursor and selection on
  refusal. Invalidate old mention reads only when their draft is retired.
  Do not let a late read append to an empty or replacement composer.
- Route the confirmation through the existing measured input owner. Keep
  distinct decisions distinct. Discard never authorizes cancelling a hosted
  workflow. If the run also needs confirmation, defer committing the discard
  until the separate run decision succeeds. A cancelled replacement must
  leave existing work intact. Count actual discards once.
- Retain the defined terminal meaning of `/cancel`. Describe it as
  **End this chat and stop its turn**. Use Esc for a turn stop and disclose
  automatic continuation where relevant. A busy composer does not run
  arbitrary slash commands. Keep the non-interactive command and exit
  contracts unchanged. Test standalone chat exit 4, return to Home, normal
  Home exit and external signal handling independently.
- Clarify `chat-input.ts`'s paste predicate. A busy editable composer accepts
  type-ahead, including paste. An owning overlay, card, approval, active queue
  controls or startup state takes precedence. Remove stale inputs or give them
  accurate names. Record actual key evidence before routing. Test that a
  pasted line containing an answer or slash command cannot submit, grant,
  discard or end a session.

Test `interrupt-keymap.test.ts`, `interrupt-wiring.test.tsx`,
`home-controller.test.ts`, `chat-keys.test.ts`, `queue-host.ts`,
`type-ahead-queue.test.ts` and both mounted hosts as a single journey.
Include simultaneous draft and queue, whitespace, empty text with an
attachment, a held opener, paste, a late file read, a release racing stop,
a settled turn between presses, a saved Home draft and a failed switch.
Require zero silent discards on a first unarmed interrupt at an idle prompt.

## 2b. Read a conversation at a glance

This target is an illustrative excerpt at 80 columns. The fixed host margin
is separate from the content. A body row has no decorative box.

```text
   ›  Compare the two reports and save the differences.
      Include the limitations of the original measurements.

   ▸  4 tool calls completed · /details
   ▸  write_file failed · report.md
      Check the destination before trying the write again.

      Findings

      Both reports use the same review sample.

      › Add the supporting tests
      ────────────────────────────────────────────────────────────────────
      demo · model-a · ask · high effort · 1.2k tokens · 18% window used
      Enter send · [Ctrl+C] review draft
```

| Finding | Implementation direction and regression |
| --- | --- |
| F1/2, U03 V-05/06, U06 A-13 | In `prompt-view.tsx` colour only the prompt lead. Keep draft, paste and continuation rows at normal foreground with an inverse caret. In `transcript-row.tsx` make the first displayed user row bold and the rest normal. Keep the first-row host marker, hanging wrap and one gap before each speaker. No extra bar on each wrapped row. Exercise a 20-line draft, selection through the wrap and return from a dimmed popup. |
| F3/6/10/12/13, U03 V-03/11 | Quote bars, code gutters and separators may be muted. Keep quote text and expanded reasoning at normal foreground. Keep Ctrl+T and the existing bounded, transient reasoning panel. A strong span in a quote or group header must not clear the styling of later cells. Test `> **bold** after`, an expanded panel and a following muted separator with `backdrop-dim.test.tsx` style checks. |
| F4/9, U06 A-05, S10 P2-2 | Use the heading level already carried from `render/markdown/layout.ts`. In styled replies give H1 a bold line and one following blank, H2 bold alone, H3–H6 a compact visible level prefix and bold text. Coalesce adjacent gaps and keep headings distinct from links. Apply the 84-cell prose cap in the same layout for live and final blocks, including wrapped user text. |
| F11, S10 P3-3 | Keep short inline code accented. Give unknown, plain and unsupported fences normal foreground. Preserve syntax classes and grid-to-record fallback. Put a long link destination on a continuation line when needed, always complete, never hidden behind an active label. A separate link index would duplicate the reply and the web source viewer. |
| F14 | Keep sanitized source markers in colour-off replies under [ADR-0114 §5](../../../decisions/0114-in-house-markdown-rendering-for-the-chat-transcript.md#5-scope-and-fallbacks). Host emphasis remains available. Source headings keep their hashes, links keep targets and fences stay explicit. Revisit opt-in semantic Markdown in 2.6.L with a separate decision and an accessible fallback for unsupported emphasis. |
| F5/15, U03 V-02, U06 A-11, U09 J-11, S10 P3-2 | Drive running, completed, failed, denied and unknown outcomes from typed call state, with unit 1's colours and explicit words. Use `running · 12s` only with a real call start time, otherwise `running`. Paint the failure word in the turn summary independently of usage metadata. Keep the actionable hint directly below it. Never derive state from model text or the presence of a cross glyph. |
| S03 §4, S10 P1-3 | Give a full-screen host notice a closed margin treatment, for example the existing host word `note` in the reserved cells across both colour settings. Preserve specific tool and model-switch markers. Inline uses the existing role words. Keep a wrapped answer from imitating a notice. Examine visually similar letters in the negative corpus and record residual lookalikes. Do not rewrite ordinary quoted model text to handle them. |

Use the [Markdown pipeline](../../../reference/cli/markdown-rendering.md)
and the existing screen filter before layout. Keep a single physical row per
display line. Preserve grapheme boundaries, literal fallback, bounded caches,
stable finished blocks and the distinction between a still-open paragraph,
fence or table and a committed block. Resize invalidates layout. Verify the
new heading gaps against both screen positions and selection offsets.

## 2c. Fit the status and keep the answer visible

**Status and hints** cover F7/8/16, U03 V-04/09/13, U04 U-10 and S10
P1-2/P2-1. Use `chat-status.ts`, `status-line.ts` and the same width sent to
the drawing box. Take the already-computed content budget as input rather
than subtracting the margin a second time. Keep model and mode strong.
Prioritize provider and model, mode and explicit effort, [usage and any active limit](usage-and-budgets.md), then model window used. Put optional facts about turns, instructions and
notes in remaining space, with details reachable via `/cost`, `/context`
and `/notes`. Keep incomplete instruction warnings outside the optional
counts. Keep tokens first for unpriced models. Preserve the estimate or coverage qualifier, `unavailable` and the protection for
mode and effort. No new `/status` command. Do not replace `used` with an
ambiguous percentage.

Fit complete key and verb pairs using the shared legend renderer. Show the
highest-priority exit or abort action last. At 80–87 columns test the
76-cell sample and 69–74-cell warnings in each host. The rest state with
a single-line draft, no attachments and no dock occupies five rows. A copy
success never hides a warning. A 40-column pane may omit an optional key,
never leave a naked chord. For an unsupported size use unit 1's size guidance.

**Live turn** covers S03 §§2–4, S10 P0-2/P1-5 and U06 A-01. Use
[chat-layout.ts](../../../../apps/cli/src/render/tui/chat-layout.ts)
and the actual `ChatView` frame for all of the following.

1. Derive the available rows from the viewport or `chatFrameRows(terminalRows)`
   inline. Count every wrapped row, including draft window, waiting strip,
   attachments, Activity dock, live tools, reasoning, interruption and footer.
   When the size is unknown, keep only a minimal activity line until a finite
   height arrives. Never ask Ink to repaint a terminal-height live region.
2. Keep required controls and at least one preceding transcript row on a
   supported screen. Let the answer use the remaining rows instead of a fixed
   third. At 80×24 with no optional panels, attachments or waiting messages,
   show at least 12 answer rows if available. A 12-row answer retains the
   first and last row. Longer tails disclose earlier omitted text.
3. Clip oldest optional reasoning rows, then earlier successful live tools,
   before losing the latest answer, stop key or an unanswered decision.
   Reserve a line for attention and indicate omitted calls. Opening a sheet
   pre-empts live controls. Restore the user's scroll anchor on dismissal.
4. Verify a stream, expansion and collapse, resize down and up, settlement,
   interruption and unmount. Seed a primary-buffer sentinel and inspect
   terminal writes, including a 40×12 inline run. Verify the sentinel in a
   real terminal's scrollback as a separate result. Test an open fence,
   table, long URL, long unbroken token and a large paste.

## 2d. Fold routine calls and keep exceptions visible

The [current grouping function](../../../../apps/cli/src/render/tui/tool-groups.ts)
combines adjacent tool entries when their count reaches two. A counted failure
can disappear inside the group. Implement the following for S03 §4 and
S10 P1-4.

- Partition by session, turn and contiguous **successful calls**, including
  mixed results in one entry. Fold at two. Use the same outcome precedence
  as `toolCallText`. Apply the [workflow exception](../../../decisions/0255-keep-compact-chat-views-separate-from-execution.md)
  to contiguous workflow receipts only. Otherwise preserve individual failures, denials, pending calls,
  unknown outcomes, omissions, reviewer decisions and missing undo coverage.
  Keep a sanitized target when one exists. A missing display record must
  not be reconstructed from raw arguments. Unit 3 handles positively
  correlated worker launches before this generic projection.
- Offer keyboard access through the read-only `/details` list. Mark the
  selected group and offer `[t] Expand` or `[t] Collapse` there, never in a
  typing field. Up and Down select, Enter inspects an available call and
  Escape returns to the same group. Mirror the expansion in the alternate
  screen transcript. Advertise clicking only when actually enabled. Keep a
  visible `/details` route for keyboard-only users. During a turn use the
  existing Activity exception only for delegated work. Do not widen the
  read-only inspection gate to approvals.
- Inline cannot edit already printed static entries. Keep individual
  ordinary calls in order there and group them inside Details. Show
  changing worker counts in the live area, then print the settled group
  once. Preserve omissions and distinguish `Details expired` from a live
  result. Do not retain more data to support expanding a group.
- Reuse the same stable identity for expansion, click, keyboard, selection
  and reflow. Include the owning turn and occurrence so repeated provider
  call IDs do not collide. Abort a copy or click if the content or identity
  changed since the gesture began. Retire expansion state with the owner.
  Test two adjacent turns, duplicate IDs, growing tails, scrollback, a
  missing detail, selection through a changed interior row and a restored
  transcript. Folding changes no call count, persistence, export or token
  accounting.

## 2e. Tell the truth about copy and model changes

- In `render/clipboard.ts`, `commands/repl-commands.ts`, both host feedback
  paths and inspection views distinguish local failure, too large, and a
  locally written request. Use **Sent to terminal · paste to check** for the
  latter. Mention tmux and remote clipboard support once in Help, with
  `/scrollback` and `/edit` as alternatives. Never silently change terminal
  settings. Selection copies the highlighted rendered text. `/copy`,
  `/edit` and `/scrollback` use sanitized source held by the view.
- After an inline reset of view history, say **This view starts at the model
  switch. Earlier messages are in terminal scrollback if retained.**
  Scope `/copy-last` to the last available answer in that view. Show the
  same boundary before copying or opening an editor. Never fetch additional
  saved content to fulfil a broader claim. Test a reseat followed by no
  reply and then by a new reply.
- U05 T-05 and U09 J-08 require the switch notice in `chat/repl-info.ts`
  to describe effective mode, effort and any session approvals cleared.
  Derive facts from the rebuilt session, including reapplying a connection.
  Preserve the transfer disclosure for sent text, attached file contents,
  bounded call receipts and answered questions. Explain that tool arguments
  and results do not follow. Name the destination of a kept, paused queue.
  No disclosure should imply that a failed switch used the requested model.
- Verify one post-restore resume hint on a normal, saved standalone exit,
  using the canonical `relavium chat resume` spelling. Preserve existing
  checks for a saved turn, an eligible interactive owner and termination.
  An unreadable or unsaved history cannot justify a success statement.
  In hosted chat use Home's saved-chat route.

## Baseline checks and completion

On 2026-12-14 the following existing tests passed on the reviewed development
tree, 10 files and 776 tests. These exercise today's code, including behaviour
to be changed. No physical terminal, clipboard acknowledgement, screen
reader or new behaviour is certified by this run.

```sh
cd apps/cli
pnpm exec vitest run --maxWorkers=2 \
  src/render/tui/chat-status-drawn-rows.test.tsx \
  src/render/tui/chat-grid-chrome.test.tsx \
  src/render/tui/chat-live-region-budget.test.tsx \
  src/render/tui/interrupt-keymap.test.ts \
  src/render/tui/interrupt-wiring.test.tsx \
  src/render/tui/markdown-text-selection.test.tsx \
  src/render/tui/tool-groups.test.tsx \
  src/render/tui/native-prompt-guards.test.ts \
  src/render/tui/native-prompt-field-characters.test.ts \
  src/render/tui/chat-keys.test.ts
```

- [ ] Capture before and after frames for each affected key state. Keep
  prior assertions about guard ordering, restored words and source bytes.
  Show the regression failing on the old behaviour for each actual defect.
- [ ] Extend the width and colour tests to both mounted hosts and a real
  process, including `--no-mouse`, disabled colour, inline and reduced motion.
  Test both normal Markdown and raw source. Demonstrate identical stable
  rows in live and completed replies and no lost owner on repeated input.
- [ ] Update the [chat guide](../../../reference/cli/chat-session.md),
  [accessibility](../../../reference/cli/accessibility.md),
  [Markdown](../../../reference/cli/markdown-rendering.md),
  [Home](../../../reference/cli/home.md) and [surface language](../../../reference/cli/surface-language.md)
  with the controls, copy limits, retention and revised hints. Apply the
  phase review tier to the terminal, approval, queue, clipboard and resume
  paths. Record separately any unverified terminal or assistive technology.
