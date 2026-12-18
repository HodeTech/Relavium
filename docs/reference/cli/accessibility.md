# CLI accessibility — the full-screen renderer and its escape hatch

The interactive surfaces (the bare-invocation [Home](home.md) and [`relavium chat`](chat-session.md))
render in one of two modes ([ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md) §e).
This note documents the accessibility trade-off between them and the explicit, always-available
path back to the accessible one — an escape hatch, never a trap.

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
text ([the transcript grid](chat-session.md#selection-copy-and-the-documents)). The selection extends past a screenful by holding the pointer at the viewport's edge (continuous, accelerating scroll) or scrolling the wheel while holding the selection, and
the copy goes to the system clipboard over **OSC 52**, which works over SSH and inside a container.

Copy-on-select is on by default. Turn it off with **`[preferences].copy_on_select = false`** and the highlight
stays while the clipboard is left alone. On a copy a brief **`Sent to terminal clipboard` toast** flashes above the status footer for
~2 s (a plain `[Sent to terminal clipboard]` under `NO_COLOR` / `--no-color`) — rendered outside the transcript so it never re-wraps the
lines just selected. The toast fires after the **local native write completes**; enqueueing alone is not
delivery. This is *not* the same as the terminal accepting the clipboard request (see below). A local write failure shows a fixed failure notice without the native error text; a selection too large for the OSC 52 payload shows a transcript note instead.

**OSC 52 has no acknowledgement**, so a copy can be *emitted* — and the `Sent to terminal clipboard` toast shown — but never
independently *confirmed* to have reached the clipboard:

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

Four in-app **copy-and-search hatches** exist, in a live chat on either surface:
**`/scrollback`** prints the whole transcript to the primary buffer — where the emulator's own scrollback,
search, selection and copy all work — and waits for Enter before repainting; **`/edit`** opens the transcript
read-only in `$EDITOR`; **`/copy-last`** copies just the latest nonempty assistant message; **`/copy`** puts the whole transcript on the system clipboard over OSC 52 (the unwrapped
document, unlike a mouse selection's visual rows). The three whole-transcript hatches carry the transcript's text form: the person's turn
starts with `> `, and there is no margin and no blank row between turns. None needs the mouse, and all restore every terminal mode on
the way back.

**Caveat (found by the PR #103 review, 2026-11-28; not fixed):** "whole" means the whole of what the live view holds. On the inline
renderer, after a `/models` reseat (an inline reseat does not reprint the earlier static entries), the three hatches see the entries
from the reseat on; the earlier turns stay in the terminal's own scrollback and in the saved session (`relavium chat-export`). The full-screen
renderer carries its current view across a reseat. Registered in [deferred-tasks.md](../../roadmap/deferred-tasks.md#mvp-11-pr-103-review-follow-ups-2026-11-28).

## The escape hatch — the inline renderer

The **inline renderer** is retained, first-class, and keeps the pre-full-screen
output mode. Interactive Markdown now uses the [shared semantic projection](markdown-rendering.md); color-disabled output retains its source markers. It prints to the primary buffer as ordinary lines, so the terminal emulator's **native
scrollback and screen-reader support apply**. Choose it in either of two ways:

- **`--no-alt-screen`** — a per-invocation flag ([commands.md](commands.md#global-options)): `relavium --no-alt-screen`, `relavium chat --no-alt-screen`.
- **`[preferences].alt_screen = false`** — a durable opt-out in `~/.relavium/config.toml` ([config-spec.md](../contracts/config-spec.md)).

The flag overrides the config key. A **non-TTY / `--json` / CI** path is **always** inline
regardless (there is no interactive terminal to take over), so machine output is unaffected by the
default.

**The inline renderer says who spoke in words** ([the transcript grid](chat-session.md#the-inline-renderers-words)). Each row
of the chat is a margin (6 columns from 80 to 99 columns, 8 from 100) and the content: `you` on the first row of the person's turn,
`agent` on the first row of a reply, `tool` on each tool-call row and `note` on the model-switch notice, so a line reads
`you Add the VAT …` and `agent total() now multiplies …`. The words are a closed set of plain ASCII, not a glyph and not
colour, so they are the same with `NO_COLOR` and `--no-color`, under a non-UTF-8 code page and under `LC_ALL=C` (nothing in
the CLI detects the locale; the plain glyph form follows colour, not locale). A wrapped row hangs, with a blank margin and the
text where the first row's text started; it never begins with the space the line broke at; and one blank row separates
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
- **The flat text forms keep the colour-off residual.** `/copy`, `/edit` and `/scrollback` have no margin and start the
  person's turn with `> `, so a model line `> x` there looks like the person's turn. The grid does not close this: a flat
  text has no place for a mark that the model cannot write ([ADR-0145](../../decisions/0145-the-cli-has-one-surface-language.md#6-the-speaker-marker) §6).

## Other accessibility properties (both renderers)

- **Color is never required for meaning.** `NO_COLOR` / `--no-color` degrade to a legible,
  color-free rendering; status is carried by text, not color alone.
- **The plain forms are drawn exactly when colour is off.** With `NO_COLOR`, `--no-color` or `FORCE_COLOR=0` every
  status and marker glyph of the one glyph table is drawn in its ASCII form (`✓` as `ok`, `✗` as `x`, `‖` as `||`, `◐` as
  `~`, `›` as `>`, `━` as `=`; each of the 30 roles has its own form of at most three columns), and nothing else switches
  them: no code reads a locale. A status keeps the word that stands beside its glyph. Bold, inverse and underline are not
  colour and stay (they are written as literal SGR sequences, so a colour level of 0 cannot strip them), so a selected row
  is marked by `>` and inverse and the **prompt's cursor cell stays visible**; dim is not relied on, so the Home's dim example
  reads `e.g. summarize the files in this folder`. (`TERM=dumb` shows no prompt cursor.) The table is
  [surface-language.md](surface-language.md#3-the-glyph-table); the colour precedence is [commands.md](commands.md#output-modes).
- **Syntax colour is decoration.** A highlighted code block ([ADR-0144](../../decisions/0144-fenced-code-is-highlighted-by-an-in-house-lexical-scanner.md))
  only classes text that is already shown, so `NO_COLOR` / `--no-color` draw the source unchanged. It uses five named ANSI
  colours, bold and dim, so the terminal's own theme sets the shades; a comment is dim, and a diff line also carries its
  `+` or `-`. The class list and the colours are in [markdown-rendering.md](markdown-rendering.md#syntax-highlighting).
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

**MVP-4 step 5 (2026-11-20): the `/permissions` sheet, a popup since MVP-11 unit 8** ([ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §2, [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) §10) works in the inline renderer, which is the accessible mode, and not only in the full-screen one: inline it is a framed block that replaces the body, drawn with rules and no side bars. It reads the same with colour off: the highlighted row is marked `›` (`>` in the plain glyph form), the sections have headings, hidden rows are counted by `▲ n more` / `▼ n more`, and a withdrawal's question is the popup's second step, in words, not a colour. Below 80×24 a note replaces it. `Esc` on the question keeps the row (a second `Esc` closes the popup); `Ctrl+C` closes it from either step; neither ever withdraws. The arming keys are `d`, `Delete` and `Backspace`, and the legend names `[d] / Del` (the Backspace key arms too and is not on the legend). The contract is [command-permissions.md](command-permissions.md#in-the-chat-permissions-a-popup). The same popup opens on the bare Home and from a bare `relavium permissions` on a terminal, with the same words and glyphs and below the same 80×24 floor.

**MVP-4 step 6 (2026-11-21): `Esc` leaves the full view for the card** ([ADR-0137](../../decisions/0137-permissions-is-a-sheet-and-esc-steps-back-out-of-the-full-view.md) §4). The keys are named in words on the screen (`Esc back`, `Ctrl+C stops the turn`), not by colour, in the inline renderer as in the full-screen one; stepping back answers nothing and needs no visible frame, so a screen too small to read still says `[Ctrl+N] denies · Esc back · Ctrl+C stops the turn.` and `Esc` still leaves it.

**MVP-8 (2026-11-23): the Home's new screens** (the run view and its cards, the Runs screen, the `/import`, `/pricing` and export cards and, since MVP-11 unit 8, the `/workflows`, `/agents`, `/help` and `/mode` popups; see [home.md](home.md)) carry the properties above and add these, all in words and glyphs and none in colour alone:

- **Every screen names its keys.** A legend under each screen and popup lists what it answers to, the way out last (`Esc back to Home`, `Esc back`, `Ctrl+Y writes`); the Runs screen's list legend names `Esc / [Ctrl+C] back to Home` where both fit 80 columns; nothing needs a mouse. A legend leaves out only keys it has no room for, and [home.md](home.md#the-runs-screen-active-and-history-mvp-8-step-4-2026-11-23-narrowed-in-mvp-11-unit-8-2026-11-27) lists them.
- **State is a glyph and a word.** A run reads `✓ completed`, `✗ failed`, `‖ paused` on the Runs screen and `✓ done 3h ago`, `‖ waiting 5m` in the `/workflows` popup; an agent file or a workflow file `✓ ready` or `✗ invalid`; a pin `★ pinned` or the word `pinned`, and `? other project`; colour only emphasises. An absence has a sentence, never a bare dash.
- **Nothing is hidden without a marker, and every screen fits 80×24.** A list longer than its screen is windowed with `▲ N more` and `▼ N more` (the Runs screen's lists, the palette, a select prompt, the popups' lists), the highlighted row is always on a drawn row, and below 80×24 a screen says to enlarge the terminal and answers only the keys that leave it (a popup is replaced by a note).
- **A card is answered only once it is on screen.** A card answered by a Ctrl chord (a gate, a budget abort, an MCP consent, and the `/import`, `/pricing` and export cards) counts its chord after the frame that shows the card has been painted, after its dwell and quiet gap, and a held key cannot answer the next card; a card that cannot be seen cannot be answered by accident. **The lockout of a card answered by a Ctrl chord runs from the moment the card appeared**, not only from the answer before it, so a key held through the card's opening never answers it at any repeat rate and each refused press restarts the wait; while it holds, the key row says so in words, with `(wait)` after the verb (`[Ctrl+Y] Create them (wait)`), and the row is whole again when the card opens. Two questions are lighter on purpose: the exit guard's `Ctrl+Y` needs the painted frame and the lockout but no dwell or gap, since a key opened it and it is read before it is answered, and the question whether to continue a run parked on media jobs is a Yes/No with No as its default, so an `Enter` typed ahead, `Esc` and `Ctrl+C` all answer No and nothing starts.
- **Text from files and models stays inside its row.** A gate's message is drawn behind a gutter with host glyphs and answer-chord spellings replaced, an agent's prompt is shown as a scrubbed head, and every line passes the display-boundary sanitizer.

**MVP-11 unit 8 (2026-11-27): sheets, the wait clock, the inspection popup and the Home's popups** ([ADR-0147](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md); [chat-session.md](chat-session.md#the-sheet-frame-and-the-wait-clock-mvp-11-unit-8-2026-11-27), [home.md](home.md#the-homes-management-popups-mvp-11-unit-8-2026-11-27)) add these, in words and shapes and none in colour alone:

- **A sheet's rule is told from a thin rule without colour.** The cards that ask for a decision (the approval, the agent's question, the checkpoint, and on the Home the gate and budget cards and the exit guard) open with a heavy rule, `━━ Approval needed ━━━ waiting 0:41 ━━`. With `NO_COLOR` or `--no-color` the heavy glyph is `=` and a thin rule is `-` (`== Approval needed ===== waiting 0:41 ==`), so the two stay apart by shape, and the label and the clock are words. The sides are open: no border glyph is read on every line.
- **The wait clock is words, and it is still where the person reads.** In the full-screen renderer it reads `waiting 0:41`, then `waiting 2m`, `waiting 1h 07m` and `waiting 1d 03h`; **inline, the accessible mode, it is a static `waiting since 14:05`** (with the day, `Nov 25 14:05`, when the wait began on an earlier day) and **nothing repaints on a timer**, because a live region rewritten every second is hostile to assistive tools and costly over SSH. A locked key says `(wait)` in words. The [decision legend](surface-language.md) keeps the text at full intensity.
- **A popup draws no more than the accessible mode can read.** Inline, a popup is a framed block that replaces the body, with rules and no side bars, no spinner and no ticking text, its lists windowed to ten rows or fewer, and never taller than `rows − 1` lines. With colour off its glyphs are their ASCII forms. The effect of a mode that approves without a card (`accept-edits`, `auto` in `/mode`) is amber, and where colour is off it leads with `! ` (the plain form of the warning glyph), so it reads as a warning before the key that applies it.
- **The inspection popup names its keys and never answers by accident.** `[v]` opens the approval inspection frame (`columns − 2` by `rows − 1`); read-only `/details` and transcript tool details open a centred, opaque popup over the chat in the alternate screen, dimmed behind with colour on, or replace the live region inline; `Esc` and `[b]` step back to the approval and never reject, a mashed `Esc` right after a step back is ignored for 400 ms, and the legend says `[Ctrl+C] stops the turn`. A page that did not fit its popup cannot be acknowledged, so Allow stays locked rather than unlock for content the person could not see.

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
| 3 | **The status segments never depend on their marker.** `instr <n>` and `notes +<n>` read as words and a number; the warning marker after `instr` (`⚠`, plain `!`) is a shape, and the fact it points at is also a **notice line** and a row in `/context` | the status line |
| 4 | **The sheet's rule is told from a thin rule without colour**: the consent sheet and the mode-labelled approval rule use the same heavy glyph (`=` without colour). The mode and the reason are **words in a row** (`Approval needed · auto mode`, `Asked because: …`), never a colour, and a reason row is at most 77 columns so it is not cut at 80×24 | the approval cards, the consent sheet |
| 5 | **The escalation is a sentence, not a colour:** the card says in words that the command needs to leave the confinement and that only *Once* is offered (`This command needs to leave confinement: <reason>. Allow once only.`; on the reactive card `It may need to leave confinement: …`, with the reason row `needs more than the confinement allows`; the proactive card's reason row is the command's own `c3_*` words); a warning row begins with the `warning` glyph or its plain `!` and a sentence ([command-permissions.md](command-permissions.md#confinement-in-auto-and-the-escalation-card)) | the escalation card |
| 6 | **Every new popup works inline**: a framed block that replaces the body, with rules and no side bars, no spinner and no ticking text, lists windowed to ten rows or fewer, never taller than `rows − 1` lines, glyphs in their ASCII forms with colour off. A list longer than its window carries `▲ n more` and `▼ n more` | `/context`, `/undo`, `/notes`, `/skills`, `/init`, `/permissions` |
| 7 | **Nothing repaints on a timer in the accessible mode.** The consent sheet shows `waiting since 14:05` inline, as every sheet does. The queue strip and the status segments repaint **only when their facts change** (a key, a turn event, a note saved), never on a clock; no new source above 1 Hz exists in any renderer | the sheets, the strip, the status line |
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
distinguish empty results from unusable ones. Guided search shows
unverified server text or `No usable response`. The paid route warns
of possible credits even in a collapsed group. Inspect a call with `/details`. Live evidence expires and a
restored conversation cannot open the old source. The
[local checks](../../roadmap/phases/mvp-7/results.md) leave real
assistive technology and participant trials open.

## See also

- [home.md](home.md) · [chat-session.md](chat-session.md) — the two interactive surfaces.
- [config-spec.md](../contracts/config-spec.md) — `[preferences].alt_screen`.
- [commands.md](commands.md#global-options) — `--no-alt-screen`, `--no-color`.
- [ADR-0068](../../decisions/0068-full-screen-tui-renderer-ink7-harness.md) — the full-screen renderer decision.


## Terminal keyboard compatibility

Use **Shift+Enter** for a new line and **Enter** to send. Ink requests enhanced keyboard input on interactive terminals and restores the previous mode when it finishes. Capable terminals distinguish the modifier; legacy terminals keep their existing key encoding. A terminal that
encodes both keys as carriage return cannot distinguish them; **Ctrl+J** always
remains available. In VS Code, if Shift+Enter still sends, an optional terminal
keybinding can emit the distinct Shift+Enter sequence instead:

```json
{
  "key": "shift+enter",
  "command": "workbench.action.terminal.sendSequence",
  "args": { "text": "\u001b[13;2u" },
  "when": "terminalFocus"
}
```

This is an editor-level setting, not a Relavium permission or automation setting.
See [VS Code terminal keybindings](https://code.visualstudio.com/docs/terminal/advanced#_custom-sequence-keyboard-shortcuts).
