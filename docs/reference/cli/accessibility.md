# CLI accessibility — the full-screen renderer and its escape hatch

The interactive surfaces (the bare-invocation [Home](home.md) and [`relavium chat`](chat-session.md))
render in one of two modes ([ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md) §e).
Use the inline renderer to keep terminal scrollback and the terminal's own screen-reader support.
Both interactive renderers require cursor positioning. With `TERM=dumb` or `TERM=unknown`,
Home and interactive chat ask you to use a capable terminal or run `relavium --help`.
The same applies when `TERM` is missing or blank, except on a Windows console with
cursor support. Neither `--color` nor `--no-alt-screen` bypasses this check.

Home and interactive chat request **Relavium** as the terminal title in both modes.
The CLI uses the native Windows console title for Command Prompt and PowerShell.
On terminals that support a title stack, it restores the previous title on exit and
while an editor or job-control shell has the terminal. The title never includes a
project name or conversation text. Scripts and JSON output receive no title controls.

A terminal may keep its own label. For example, VS Code's default process-based tabs
on macOS can show `node`, and Windows Terminal profiles can suppress application titles.
Relavium leaves those preferences unchanged.

## The trade-off

| | Full-screen (alternate-screen) | Inline |
|---|---|---|
| Default | **on a TTY** (since 2.6.F Step 4b-3) | the fallback / opt-out |
| Terminal buffer | the **alternate screen** (DECSET 1049) — a fresh buffer with **no scrollback** | the **primary** buffer + its native **scrollback** |
| Scroll-back | in-app only (**PgUp/PgDn**, **Ctrl+Home/Ctrl+End**, auto-follow) | the terminal emulator's own scrollback |
| Screen readers | **inherently inaccessible** — a raw-mode, full-screen redraw loop carries no live-region / document semantics for assistive tech to follow | the emulator's own accessibility support applies (it is ordinary line output) |
| Mouse text-selection | **in-app** click-drag + copy-on-select (2.6.F Step 6); the emulator's **bypass modifier** still reaches its own selection | native click-drag selection |

The full-screen mode is a keyboard-driven, `ink`-redrawn viewport: it takes over the whole
terminal, runs in **raw mode**, and repaints frames in place. That is what makes long responses
scrollable in-app, but it is also **inherently inaccessible to screen readers** — there is no
DOM/live-region model for assistive technology to track, and the alternate buffer discards the
scrollback a screen reader would otherwise read. This limitation is intrinsic to a full-screen TUI,
not specific to Relavium.

Full-screen mode also enables terminal **mouse reporting** (DECSET 1002 + 1006) so the wheel scrolls the
transcript. The emulator then forwards clicks to Relavium instead of running its own selection — so Relavium
runs the selection itself (2.6.F Step 6): **drag to select, release to copy**. The highlight shows exactly
what will be copied, and that is the content a person sees: the speaker marker in the margin and the
text form's leading `> ` are not part of it, and a press in the margin starts at the first column of the
text ([the transcript grid](chat-session.md#selection-copy-and-the-documents)). To extend a selection,
hold the pointer at the viewport edge or scroll the wheel while dragging. Relavium sends
the selection to the terminal using **OSC 52**. Set `[preferences].copy_on_select = false`
to keep the highlight without sending a clipboard request.

**`Sent to terminal · paste to check`** means the local write completed. OSC 52 has no
acknowledgement. Paste in a safe place to verify the contents before using them. The
brief message appears above the footer when no warning needs that row. A local write
failure and an oversized selection each have their own notice.

Clipboard support depends on the terminal and any remote connection.

- **tmux** honours an application's OSC 52 only under `set-clipboard on`, and the DCS passthrough only under
  `allow-passthrough on`. Relavium emits both forms, so setting *either* option works; stock tmux sets neither.
- **VS Code's Remote SSH terminal** silently drops OSC 52 entirely.

If you would rather keep the emulator's native selection than the wheel, turn mouse reporting off:
**`--no-mouse`** for one invocation, or **`[preferences].mouse = false`** durably
([config-spec.md](../contracts/config-spec.md)). This also turns off in-app selection and copy-on-select — there
is no gesture left to produce them. The keyboard scroll keys (PgUp/PgDn, Ctrl+Home/Ctrl+End) are unaffected.
The inline renderer never enables mouse reporting at all, and the bare **Home landing** does not either — capture is armed only while a chat owns the screen.

Even with mouse reporting on, the emulator's **bypass modifier** still reaches its own selection — commonly
**Shift** (xterm, GNOME Terminal, Konsole, Windows Terminal), **Option (⌥)** on iTerm2. Which modifier applies is
a property of the terminal, not of Relavium.

In either chat, use `/scrollback` to search or select text in the primary terminal
buffer. Press Enter to return. Use `/edit --here` to search a read-only snapshot in chat.
Type a filter, select an entry with the arrows and press Enter. Press Esc to
go back. The short command `/edit` opens this reader when no editor is set.
Otherwise it sends a temporary copy to `$VISUAL` or `$EDITOR`.
Reading works without terminal clipboard support. `/copy` requests the unwrapped
text over OSC 52. `/copy-last` requests just the latest available assistant answer.

All four commands use [the current view](chat-session.md#selection-copy-and-the-documents).
After a model switch or a tool refresh inline, look in your terminal's scrollback for
earlier messages. The terminal may have discarded them.

## The escape hatch — the inline renderer

The **inline renderer** is retained, first-class, and keeps the pre-full-screen
output mode. Interactive Markdown now uses the [shared semantic projection](markdown-rendering.md); color-disabled output retains its source markers. It prints to the primary buffer as ordinary lines, so the terminal emulator's **native
scrollback and screen-reader support apply**. Choose it in either of two ways:

- **`--no-alt-screen`** — a per-invocation flag ([commands.md](commands.md#global-options)): `relavium --no-alt-screen`, `relavium chat --no-alt-screen`.
- **`[preferences].alt_screen = false`** — a durable opt-out in `~/.relavium/config.toml` ([config-spec.md](../contracts/config-spec.md)).

The flag overrides the config key. Plain output, `--json` and one-shot chat use
[non-interactive output](commands.md#output-modes) and have no interactive grid.

**The inline renderer says who spoke in words** ([the transcript grid](chat-session.md#the-inline-renderers-words)). Each row
of the chat is a margin (6 columns from 80 to 99 columns, 8 from 100) and the content: `you` on the first row of the person's turn,
`agent` on the first row of a reply, `tool` on each tool-call row and `note` on ordinary notices and model switches, so a line reads
`you Add the VAT …` and `agent total() now multiplies …`. These four words stay the
same in every locale and colour setting. If the word and a space cannot fit in the margin, the word
appears on its own line before the text. Below five columns new entries wait for more room.
Wrapped text starts under the first row's text,
with a blank margin. One blank row separates
the person's turns and the replies. A native selection in the terminal copies the margin with the content, so the words
come with it.

What the words do not do, said plainly:

- A screen reader does not announce indentation, so a hanging row (its margin is blank) reads as the continuation of the
  row above it. A row of a reply, a tool call or a notice that **begins with one of the four words** (any case, a whole
  word) is therefore given its own entry's word: a reply row that begins `you should rerun …` reads `agent you should
  rerun …`. The extra `agent` is a cost, paid so that no model row reads as the person's turn; the person's own turn is
  never given another speaker's word.
- With colour off the speaker is carried by position and bold: the full-screen margin shows a bold `>` for the person's
  turn, and a model line that starts with `> ` stands in the content column, after the blank columns, never in the margin.
- **Speaker labels in text.** The [local reader](chat-session.md#selection-copy-and-the-documents)
  identifies the speaker above each entry. The flat documents from `/copy`, the external editor
  and `/scrollback` have no margin and start the
  person's turn with `> `, so a model line `> x` there looks like the person's turn. The grid does not close this: a flat
  text has no place for a mark that the model cannot write ([ADR-0145](../../decisions/0145-the-cli-has-one-surface-language.md#6-the-speaker-marker) §6).

In inline mode a new approval, question, checkpoint or workflow decision gets a
short line in terminal history. Revisiting a question, resizing and rejected
input do not repeat it. This line stays out of the conversation, copies and
machine output. Ordinary feedback stays until the next deliberate interaction.
A warning takes precedence over a clipboard acknowledgement.

## Terminal setup example

In your terminal emulator, try a monospace font at 15–16 px, line height
1.2–1.35, ligatures off and a distinct bold face. Check that `› ▸ ⇄ ◐ ◉ ━`
each fit a cell. Increase the font size if needed and check the resulting
column count. The CLI does not change your emulator settings. In the
interactive `/doctor` report, check the current renderer, palette and progress
style. The emulator determines actual contrast and font coverage.

## Colour, shape and motion

Open `/settings` and choose **Terminal & display**. The display controls show what this
terminal can use. Saving **Colours** or **Reduce motion** updates the current interface.
Changes to the alternate screen and mouse settings take effect on the next start.

- **Colours** defaults to **Terminal**. Preview **Pastel dark** on a dark background or
  **Pastel light** on a light background. Choose **Terminal** again to reset the colours.
  Pastels require `COLORTERM=truecolor`, `COLORTERM=24bit` or a `TERM` ending in `-direct`.
  Otherwise the CLI uses terminal colours and keeps your saved choice.
- **Reduce motion** skips the Home slide and holds progress markers still. It leaves
  colour unchanged. Inline already uses still markers. Incoming text, new results and
  expiring choices can still update the screen.
- **Colour overrides** apply for one invocation. `--color` and `--no-color` take priority
  over the environment. Otherwise a nonempty `NO_COLOR`, `FORCE_COLOR=0` or
  `FORCE_COLOR=false` turns colour off. See [output modes](commands.md#output-modes).
- **Plain markers** help when symbols are missing or misaligned. Try `--no-color`.
  The prompt uses `>` and the sheet rule uses `=`. The display also checks the first
  nonempty value of `LC_ALL`, `LC_CTYPE` and `LANG`. A locale such as `C` selects plain
  forms for controls such as the prompt even with colour enabled. Some text and symbols
  can still contain Unicode. The locale check leaves your text intact.

## Other accessibility properties (both renderers)

- **Read the key and its action together.** The [key hints](surface-language.md#2-the-key-hint-grammar)
  name the way out last. A key marked `(wait)` is temporarily unavailable. Plain hints
  can use `Up/Down` for the arrow keys and `|` between actions. Bold, inverse and
  underline remain available with colour off. The cursor uses inverse video.
- **Syntax colour is optional.** With colour off, code and Markdown markers remain
  readable as source. See [syntax highlighting](markdown-rendering.md#syntax-highlighting).
- **Keyboard-only.** Core navigation needs no mouse — **PgUp/PgDn** page the transcript,
  **Ctrl+Home/Ctrl+End** jump to the top/tail, and **auto-follow** re-pins to the newest output.
  Mouse-wheel scrolling is an optional convenience, not a requirement.
- **Untrusted text is sanitized at the display boundary** (terminal-escape + bidi/Trojan-Source
  stripping), so model / MCP / pasted content can neither forge the UI nor spoof the reading order. In the chat it is
  also laid out in the content column only, so it cannot stand in the margin where the host draws who spoke
  ([the transcript grid](chat-session.md#the-transcript-grid-mvp-11-unit-9-2026-11-27)).

**MVP-3 Step 2 accepted on development (2026-11-12):** approval and tool details provide the
same keyboard and color-independent inspection in inline and alternate-screen
chat. The [interaction contract](chat-session.md#proposed-mvp-3-interaction-contract)
owns navigation, explicit reveal, escaped invisible characters, full-view
coverage and the 80×24 visibility guard. Approval requires the current measured
frame to have been flushed; resizing or clipped controls require renewed
visibility. Transcript hatches carry conversation text and safe structural
tool summaries, while private preview/reveal buffers remain in the live view.
These properties do not add assistive-technology semantics to the full-screen
renderer.

**MVP-4 step 4 (2026-11-19): the command card** carries the same properties, in words
and not in colour: its standing, directory and warnings are plain rows (`⚠` plus
the sentence; colour only emphasises), a locked answer is missing from the key row
and the lock is explained in a sentence, the open two-step question is the card's
plainest text. Only plain Enter confirms the wider grant. Other keys cancel
that question. Ctrl+Y can still allow the current call once, and Ctrl+N
denies it. A note explains how to retry after an early or late Enter.
A control character or an empty argument
shows as an escape or `(empty)` instead of nothing. The contract is
[command-permissions.md](command-permissions.md#the-command-card).

**Permissions and discovery.** The [permissions overview](command-permissions.md#in-the-chat-permissions-a-popup)
groups controls by scope. Use the words on each row to distinguish a saved
rule, current access and an unavailable check. In an interactive chat open
**Commands and tools** to inspect session approvals. The highlight uses `›`
or plain `>`. A count tells you about hidden rows. Read the withdrawal
question before answering. `Esc` keeps the approval. On a terminal the
bare `relavium permissions` command stays open through related settings
and masked input. Close the overview to finish.

In [Home](home.md) and chat, `/help` lists the actions for the current
surface. The palette explains unavailable commands in text. On first
launch the local sample has an explicit Run decision. In `/resume` the
scope, page and short identifiers help distinguish matching rows. Tab
switches between this folder and all folders. Esc returns without opening a
conversation. During `Enter resume (wait)`, release Enter. Move to a row
or wait for the hold to end before selecting it. A chat's
`/clear` always announces a departure review, including the count of
unsent items where applicable. Only a fresh `Ctrl+Y` after the displayed
wait can start a new chat. See [the review](chat-session.md#the-interrupt-keymap--mvp-4-adr-0115).

**MVP-4 step 6 (2026-11-21): `Esc` leaves the full view for the card** ([ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §4). The keys are named in words on the screen (`Esc back`, `Ctrl+C stops the turn`), not by colour, in the inline renderer as in the full-screen one; stepping back answers nothing and needs no visible frame, so a screen too small to read still says `[Ctrl+N] denies · Esc back · Ctrl+C stops the turn.` and `Esc` still leaves it.

**MVP-8 (2026-11-23): the Home's new screens** (the run view and its cards, the Runs screen, the `/import`, `/pricing` and export cards and, since MVP-11 unit 8, the `/workflows`, `/agents`, `/help` and `/mode` popups; see [home.md](home.md)) carry the properties above and add these, all in words and glyphs and none in colour alone:

- **Every screen names its keys.** A legend under each screen and popup lists what it answers to, the way out last (`Esc back to Home`, `Esc back`, `Ctrl+Y writes`); the Runs screen's list legend names `Esc / [Ctrl+C] back to Home` where both fit 80 columns; nothing needs a mouse. A legend leaves out only keys it has no room for, and [home.md](home.md#the-runs-screen-active-and-history-mvp-8-step-4-2026-11-23-narrowed-in-mvp-11-unit-8-2026-11-27) lists them.
- **State is a glyph and a word.** A run reads `✓ completed`, `✗ failed`, `‖ paused` on the Runs screen and `✓ done 3h ago`, `‖ waiting 5m` in the `/workflows` popup; an agent file or a workflow file `✓ ready` or `✗ invalid`; a pin `★ pinned` or the word `pinned`, and `? other project`; colour only emphasises. An absence has a sentence, never a bare dash.
- **Nothing is hidden without a marker, and every screen fits 80×24.** A list longer than its screen is windowed with `▲ N more` and `▼ N more` (the Runs screen's lists, the palette, a select prompt, the popups' lists), the highlighted row is always on a drawn row, and below 80×24 a screen says to enlarge the terminal and answers only the keys that leave it (a popup is replaced by a note).
- **A card is answered only once it is on screen.** A card answered by a Ctrl chord (a gate, a budget abort, an MCP consent, and the `/import`, `/pricing` and export cards) counts its chord after the frame that shows the card has been painted, after its dwell and quiet gap, and a held key cannot answer the next card; a card that cannot be seen cannot be answered by accident. **The lockout of a card answered by a Ctrl chord runs from the moment the card appeared**, not only from the answer before it, so a key held through the card's opening never answers it at any repeat rate and each refused press restarts the wait; while it holds, the key row says so in words, with `(wait)` after the verb (`[Ctrl+Y] Create them (wait)`), and the row is whole again when the card opens. Two questions are lighter on purpose: the exit guard's `Ctrl+Y` needs the painted frame and the lockout but no dwell or gap, since a key opened it and it is read before it is answered, and the question whether to continue a run parked on media jobs is a Yes/No with No as its default, so an `Enter` typed ahead, `Esc` and `Ctrl+C` all answer No and nothing starts.
- **Text from files and models stays inside its row.** A gate's message is drawn behind a gutter with host glyphs and answer-chord spellings replaced, an agent's prompt is shown as a scrubbed head, and every line passes the display-boundary sanitizer.

**Activity and review controls.** Use Down on an empty composer or
Ctrl+Down with a draft. Left and Right switch tabs. Space folds or expands
a branch and Enter inspects the selected row. Return to chat to answer
a pending decision. In an enabled release pilot, read the whole paged
inventory before pressing Enter to review confirmation. Ctrl+Y confirms
only the displayed decision. Ctrl+N cancels it. Reopen Activity to check
status if a notice has disappeared. Closing inspection leaves active work
running.

**MVP-11 unit 8 (2026-11-27): sheets, the wait clock, the inspection popup and the Home's popups** ([ADR-0147](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md); [chat-session.md](chat-session.md#the-sheet-frame-and-the-wait-clock-mvp-11-unit-8-2026-11-27), [home.md](home.md#the-homes-management-popups-mvp-11-unit-8-2026-11-27)) add these, in words and shapes and none in colour alone:

- **A sheet's rule is told from a thin rule without colour.** The cards that ask for a decision (the approval, the agent's question, the checkpoint, and on the Home the gate and budget cards and the exit guard) open with a heavy rule, `━━ Approval needed ━━━ waiting 0:41 ━━`. With `NO_COLOR` or `--no-color` the heavy glyph is `=` and a thin rule is `-` (`== Approval needed ===== waiting 0:41 ==`), so the two stay apart by shape, and the label and the clock are words. The sides are open: no border glyph is read on every line.
- **The wait clock is in words.** Full screen shows `waiting 0:41`, then `waiting 2m`, `waiting 1h 07m` and `waiting 1d 03h`. Inline shows a static local start time such as `waiting since 14:05`, with the date for an earlier day. The [decision legend](surface-language.md) keeps the text at full intensity.
- **A popup draws no more than the accessible mode can read.** Inline, a popup is a framed block that replaces the body, with rules and no side bars, no spinner and no ticking text, its lists windowed to ten rows or fewer, and never taller than `rows − 1` lines. With colour off its glyphs are their ASCII forms. The effect of a mode that approves without a card (`accept-edits`, `auto` in `/mode`) is amber, and where colour is off it leads with `! ` (the plain form of the warning glyph), so it reads as a warning before the key that applies it.
- **The inspection popup names its keys and never answers by accident.** `[v]` opens the approval inspection frame (`min(columns − 2, 132)` by `rows − 1`); read-only `/details` and transcript tool details open a centred, opaque popup over the chat in the alternate screen, dimmed behind with colour on, or replace the live region inline; `Esc` and `[b]` step back to the approval and never reject, a mashed `Esc` right after a step back is ignored for 400 ms, and the legend says `[Ctrl+C] stops the turn`. A page that did not fit its popup cannot be acknowledged, so Allow stays locked rather than unlock for content the person could not see.

These properties do not add assistive-technology semantics to the full-screen renderer.

## Proposed accessibility requirements for the MVP-5 surfaces — MVP-5

**MVP-5 accessibility requirements.** The type-ahead queue passed local acceptance. The [terminal evidence](../../roadmap/phases/mvp-5/implementation-log.md#u7-terminal-key-evidence) records its separate-key route. Related decisions are
[0151 (instruction files)](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md),
[0153 (Notes)](../../decisions/0153-relavium-keeps-project-and-global-notes.md),
[0154 (asking in `auto`, with the attention bell)](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md),
[0155 (undo)](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md),
[0157 (the type-ahead queue)](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md) and
[0158 (the reviewer)](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md).
Planned in [MVP-5 units 2 to 9](../../roadmap/phases/mvp-5.md). This section is what an **accessible** build of those surfaces must do; the behaviour is owned by
[instruction-files.md](instruction-files.md), [notes.md](notes.md), [skills.md](skills.md), [command-permissions.md](command-permissions.md),
[chat-session.md](chat-session.md) and [surface-language.md](surface-language.md). It adds requirements and no exception: the properties above hold for every new surface.

**Which mode is "accessible".** There is **no `--accessible` flag**. The accessible mode is the **inline renderer** (`--no-alt-screen`, or `[preferences].alt_screen = false`), which prints into the primary buffer where the terminal's own
scrollback and screen-reader support apply; plain output (no TTY or `CI=true`), `--json` and the one-shot `-p` are the non-interactive drivers. The full-screen renderer remains inherently inaccessible to screen readers, as
[the trade-off](#the-trade-off) says, and these requirements do not change that.

### Requirements

| # | Requirement | Applies to |
|---|-------------|------------|
| 1 | **No state is carried by colour alone.** Each state below has a **word** in every renderer, and a glyph where the table gives one, with its plain form when colour is off (the glyph table of [surface-language.md](surface-language.md#3-the-glyph-table)): approved, auto-accepted, changed, skipped, saved, undone, paused, escalated, reviewed | every new surface |
| 2 | **The words are the contract.** A state is read from its text: `approved`, `auto-accepted +<a> −<r>`, `trusted by flag`, `yours`, `cut from <M>`, `changed on disk`, `withdrawn from this chat` or `withdrawn from this chat · approved again`, `skipped · <reason in words>` in `/context` (the words of [instruction-files.md](instruction-files.md) §12), and `ready`, `shadowed by <layer>`, `skipped · not approved` in `/skills` ([skills.md](skills.md) §11); `approved`, `denied · by you`, `refused · by the mode` in Recent decisions; `restored`, `deleted`, `moved back`, `kept` (with the reason) and `failed` in `/undo`; `inbox`, `pinned`, `stale` and the label `From your words:` in `/notes`; `<n> messages waiting` and `paused` in the queue strip; `· reviewed` on a tool line and `Reviewer: off`, `Reviewer: shadow` or `Reviewer: on · <model>` in `/permissions`; `Risk:` on each risk row of the `/mode` `auto` view. Colour only emphasises | `/context`, `/permissions`, `/mode`, `/undo`, `/notes`, the strip, the tool line |
| 3 | [Instruction warnings](surface-language.md#4-the-status-line) use words in both glyph profiles. Optional counts can disappear while a warning remains. The notice and `/context` supply details. | the status line |
| 4 | **The sheet's rule is told from a thin rule without colour**: the consent sheet and the mode-labelled approval rule use the same heavy glyph (`=` without colour). The mode and the reason are **words in a row** (`Approval needed · auto mode`, `Asked because: …`), never a colour, and a reason row is at most 77 columns so it is not cut at 80×24 | the approval cards, the consent sheet |
| 5 | **The escalation is a sentence, not a colour:** the card says in words that the command needs to leave the confinement and that only *Once* is offered (`This command needs to leave confinement: <reason>. Allow once only.`; on the reactive card `It may need to leave confinement: …`, with the reason row `needs more than the confinement allows`; the proactive card's reason row is the command's own `c3_*` words); a warning row begins with the `warning` glyph or its plain `!` and a sentence ([command-permissions.md](command-permissions.md#confinement-in-auto-and-the-escalation-card)) | the escalation card |
| 6 | **Every new popup works inline**: a framed block that replaces the body, with rules and no side bars, no spinner and no ticking text, lists windowed to ten rows or fewer, never taller than `rows − 1` lines, glyphs in their ASCII forms with colour off. A list longer than its window carries `▲ n more` and `▼ n more` | `/context`, `/undo`, `/notes`, `/skills`, `/init`, `/permissions` |
| 7 | **Inline progress stays still between changes.** Sheets show a fixed local start time such as `waiting since 14:05`. New input, turn events and expiring choices can still change the display. | the sheets, the strip, the status line |
| 8 | **Reading order follows use.** Inline reads the queue header first, including the pause and `auto` disclosures when applicable, then message previews in arrival order, then the prompt and hint. A popup reads from its top edge through its rail, body and legend to its bottom edge. A sheet reads from its rule through its title, body and key rows | the strip, popups, sheets |
| 9 | **The attention bell is not an alert channel.** It is written **only by the full-screen renderer**, never inline, never in plain, `--json` or one-shot output, so it adds nothing to the accessible mode and nothing to a stream a tool reads. It is one control byte, advisory (a missing one changes no decision), and the wait clock's words stay the signal that a card is waiting. `[preferences].attention_bell = false` turns it off | the bell |
| 10 | **The queue has actions in words.** `Esc stop & continue` explains what happens to waiting messages. `[Ctrl+X] [q] Queue` reveals the first waiting message and its `Remove message` action. An empty idle prompt can send all paused messages together with `Enter`. The key legend describes the current state. [Canonical keys](surface-language.md#8-glyphs-and-keys) | the queue |
| 11 | **The card owns its input.** A docked card or sheet hides the composer and strip. Unhandled keys and paste are dropped and count as input evidence. The original draft and queue return when the owner closes. The question card says `Typed keys are ignored for a moment` when its quiet window suppresses typing or paste. The queue reports refusal reasons in words. [Card and queue behavior](chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs) | the queue, the cards |
| 12 | **Untrusted text is made visible, not hidden.** Repository, note and skill text on a consent surface (the consent sheet, `/context`, `/notes`, `/skills`) shows every control and invisible character as a visible `<U+XXXX>` token, and a key token in it is made inert. A screen reader reads the token's characters, which is accepted: the alternative is text the person cannot see | the consent surfaces |
| 13 | **Keyboard only, and the floors hold.** No new surface needs the mouse; each fits 80×24 or, below it, is replaced by a note that says to enlarge the terminal and answers only the keys that leave it | every new surface |
| 14 | **Plain, `--json` and `-p` say the same facts in words.** The notice lines of [chat-session.md](chat-session.md#3-notice-lines-a-closed-set) go to **stderr**, `--json` stdout stays a pure event stream (`session:context_loaded`, `session:undo_applied` carry counts only), and no glyph, colour, bell, queue or popup is produced | the non-interactive drivers |
| 15 | **The reviewer is words and nothing else.** Its effect is the suffix `· reviewed` on the tool line, the `Reviewer:` line of `/permissions` and, when it declines, the reason row `Asked because: <the stop's words> · the reviewer was not sure`; no glyph, colour, sound or timer carries it, and a reader of the inline renderer or the plain output gets the same words | the tool line, `/permissions`, the card |
| 16 | **The risk disclosure of `auto` is words, not colour** (D101). The two reviewer notices (the session-start line and the first-approval line, the closed texts of [chat-session.md](chat-session.md#3-notice-lines-a-closed-set)) are transcript text; the risk sentences of `/permissions` are plain sentences; each risk row of the `/mode` `auto` view begins with the word `Risk:` ([chat-session.md](chat-session.md#4-the-mode-text-when-os-confinement-is-active)); the `/doctor` `reviewer` row says its risk word and `evaluated` or `not evaluated` in text. The amber of the mode's effect is emphasis only: with colour off the effect leads with `! ` and every row still reads as a risk by its words, and no state of the disclosure exists only as a colour, a glyph or a sound | the notices, `/permissions`, `/mode`, `/doctor` |

### Pins (tests the build must carry)

1. For each state of requirement 2, a test that draws the surface with colour off, in the inline renderer, and finds the state's word and no state that exists only as a colour or a glyph.
2. The surface matrix covers each new popup and the consent sheet at 80×24 and 100×30 and the below-floor note at 60×20. The mounted queue checks cover both chat hosts, both renderers and both colour settings at 80×24 and 100×30.
3. A frame test that the bell is written once at about 30 seconds in the full-screen renderer and **zero** times in the inline renderer, in plain, in `--json` and in `-p`; and that its write changes no guard result and no snapshot.
4. A test that the strip and the status segments schedule no timer in the inline renderer.
5. The reading-order tests of requirement 8: the order of the rows of a frame is the order in the text above, for the strip, one popup and one sheet.
6. Exercise a standalone `Esc`, followed by `Enter` after the idle prompt returns, with both an empty prompt and a draft. Check that the legend names the action actually available in each pause and arming state, and that the strip's state and `auto` disclosure remain readable without colour.
7. A test that a reviewer pass draws `· reviewed` as text in the inline renderer with colour off, and that no state of the reviewer exists only as a colour or a glyph.
8. A test that draws the two reviewer notices, the `/permissions` reviewer section, the `/mode` risk rows and the `/doctor` reviewer row with colour off in the inline renderer, and finds the risk in words (`can be wrong`, `Risk:`) in each, with no state carried by colour alone (the plain and `--json` drivers have no reviewer and show none of it).

## Web review and live outcomes

For [interactive Web access](chat-session.md#interactive-web-access) in the standard development build,
the full review keeps the destination in view. Follow the first unread
range and inspect wrapped spaces before allowing a request. A premature
approval key cannot confirm the next screen. See
[authored HTTP review](chat-session.md#authored-http-review) for the
key guard. A masked paste is never an instruction to send the test.

Both renderers describe whether a personal-key search was sent and
distinguish empty results from unusable ones. Account-free search shows
`web_search ✓ completed` when it returns readable text and
a short reason for a service error, empty response, unsupported format
or response the host could not display safely. A later request marked
`skipped` was never sent. The paid route
warns of possible credits. Inspect the service and the retained response
with `/details`. Live evidence expires and a
restored conversation cannot open the old source. The
[local checks](../../roadmap/phases/mvp-7/results.md) leave real
assistive technology and participant trials open.

## See also

- [home.md](home.md) · [chat-session.md](chat-session.md) — the two interactive surfaces.
- [config-spec.md](../contracts/config-spec.md) — `[preferences].alt_screen`.
- [commands.md](commands.md#global-options) — `--no-alt-screen`, `--no-color`.
- [ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md) — the full-screen renderer decision.


## Terminal keyboard compatibility

In the composer, **Enter** sends and **Shift+Enter** inserts a new line if the terminal
reports the modifier. Both interactive chat hosts request enhanced keyboard input.
If Shift+Enter sends, use **Ctrl+J** for a new line. In VS Code you can also set a
terminal keybinding that sends the distinct Shift+Enter sequence.

```json
{
  "key": "shift+enter",
  "command": "workbench.action.terminal.sendSequence",
  "args": { "text": "\u001b[13;2u" },
  "when": "terminalFocus"
}
```

This optional binding affects the editor's terminal. See
[VS Code terminal keybindings](https://code.visualstudio.com/docs/terminal/advanced#_custom-sequence-keyboard-shortcuts).

Home and chat ignore complete legacy X10 mouse reports. Hosts embedding the terminal
should pass a byte stream. If another reader has already turned several coordinate
bytes into one replacement character, the original boundary cannot always be recovered.
A single replacement character is treated as one coordinate byte.

If a disconnect leaves a local
POSIX terminal with missing echo or broken input, first make sure Relavium has exited.
At the shell prompt, run `stty sane` to restore normal input or `reset` to reset the terminal.
