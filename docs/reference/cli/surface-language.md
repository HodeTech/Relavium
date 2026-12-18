# The CLI surface language

> Last updated: 2026-11-29

- **Status**: Reference — implemented through MVP-11 unit 10 and on `main` ([PR #103](https://github.com/HodeTech/Relavium/pull/103), merged 2026-11-28); the close-out evidence says what is met, partly met and owed.
- **Surface**: the interactive CLI: the [Home](home.md) and [`relavium chat`](chat-session.md), in the full-screen and the inline renderer. The plain, `--json` and one-shot drivers draw none of it ([§7](#7-plain---json-and-one-shot-output)).
- **Decisions**: [ADR-0145](../../decisions/0145-the-cli-has-one-surface-language.md) (the language), [ADR-0146](../../decisions/0146-the-home-and-the-chat-share-one-calm-layout-and-the-first-run-has-no-dead-end.md) (the Home and the chat), [ADR-0147](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) (the sheet), [ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md) (the popup).
- **Code**: the language lives in data modules, five of which this page cites — [`repl-commands.ts`](../../../apps/cli/src/commands/repl-commands.ts), [`legend.ts`](../../../apps/cli/src/render/tui/legend.ts), [`glyphs.ts`](../../../apps/cli/src/render/tui/glyphs.ts), [`sheet-frame.ts`](../../../apps/cli/src/render/tui/sheet-frame.ts) and [`notation.ts`](../../../apps/cli/src/render/notation.ts). None imports `ink`, `react` or `node:` (a lint fence, `CLI_DATA_MODULES` in `eslint.config.mjs`).

This page is the canonical home of the **surface classes**, the **key-hint grammar** and the **glyph table** of the interactive CLI; each is stated once, here. What a particular surface says, guards and keeps is owned by the page named in [See also](#see-also), which this page links and does not copy. Where a table below and an ADR differ, the table is the built behaviour: the ADRs carry dated implementation notes for what the build changed.

## 1. Surfaces, classes and the palette

### 1.1 What a surface is

A **surface** is a place the CLI draws itself and takes the keyboard. **Who started the interaction** picks it ([ADR-0145 §1](../../decisions/0145-the-cli-has-one-surface-language.md#1-who-started-it-picks-the-surface)):

| Surface | Started by | Drawn | Closes with | Declared by |
| --- | --- | --- | --- | --- |
| **Sheet** | The system needs a decision: an approval, the agent's question, the continue checkpoint, a run gate, a budget gate, the exit guard | Docked where the prompt is; the conversation stays above | A decision chord. `Esc` and `Ctrl+C` never approve | The card itself: the registry has no sheet class |
| **Popup** | The user asked, and the result is a report, a setting, a form or a picker | A centred box over a dimmed screen; inline, a framed block that replaces the body | `Esc` | `Placement.surface: 'popup'` |
| **Screen** | The user asked, and the content is long and browsable | Takes the body: the Runs screen, the run view | `Esc` | `'screen'` (no command declares it) |
| **Palette** | The user is choosing a command while typing | Part of the prompt: under it on the Home, above it in a chat | `Esc` | Derived from the registry |
| **Instant** | The user asked, and the result is one line | None | Nothing to close | `Placement.surface: 'instant'` |

A **notification** appears on the hint row or in the popup legend beside the way back. Full screen normally shows it for three seconds. Inline waits for the next deliberate interaction. Repeating a key can leave the same message in place. A warning takes precedence over a clipboard acknowledgement. A decision keeps its keys. These messages stay out of the transcript ([notification channel](../../../apps/cli/src/popups/notifications.ts)).

An inline sheet also writes a single short announcement to terminal history when the question first appears. Returning to an earlier question or resizing does not repeat that line. See [accessibility](accessibility.md#colour-shape-and-motion).

### 1.2 The rule that picks a class

A command declares a class on **every placement**: `SurfaceClass = 'popup' | 'screen' | 'instant'` is `Placement.surface` in [`repl-commands.ts`](../../../apps/cli/src/commands/repl-commands.ts), and a placement cannot be written without one. The rule:

- a command that produces a **report, a setting, a form or a picker** is a **popup**: what you do in at most three keys and then return to what you were doing;
- a command whose result is **one line** is an **instant**;
- content you **browse and work in for a while** is a **screen**;
- a question the **system** asks is a **sheet**, which is never a command's class.

`Placement.surface` is declared data. The registry test pins the class of every placement, and nothing at run time reads it: each host routes a command to its own popup. No command declares `screen`: the Runs screen and the run view are reached from the work page, from popups and from run rows, and there is no `/runs` command ([home.md](home.md#the-runs-screen-active-and-history-mvp-8-step-4-2026-11-23-narrowed-in-mvp-11-unit-8-2026-11-27)).

### 1.3 Where each command lives

The [registry](../../../apps/cli/src/commands/repl-commands.ts) holds **39 definitions** and **87 placements**. A name offered on several surfaces is one definition with a **placement** each (`home`, `standalone-chat`, `home-chat`), and the words may differ (`/exit` leaves Relavium, ends a chat or goes back to the Home).

| Placement | Entries | Popup | Screen | Instant |
| --- | --- | --- | --- | --- |
| `home` (the bare Home) | 22 | 20 | 0 | 2 |
| `standalone-chat` (`relavium chat`) | 32 | 21 | 0 | 11 |
| `home-chat` (the chat the Home hosts) | 33 | 22 | 0 | 11 |

| Class and where | Commands |
| --- | --- |
| Popup, on the Home and in both chats | `/help`, `/workflows`, `/doctor`, `/mode`, `/permissions`, `/models`, `/notes`, `/skills`, `/settings`, `/mcp`, `/create`, `/author`, `/library` |
| Popup, on the Home only | `/providers`, `/init`, `/import`, `/pricing`, `/run`, `/agents` |
| Popup, on the Home and in the Home-hosted chat | `/resume` |
| Popup, in both chats only | `/export`, `/agent`, `/cost`, `/effort`, `/details`, `/context`, `/undo`, `/activity` |
| Instant, on the Home and in both chats | `/exit`, `/clear` |
| Instant, in both chats only | `/cancel`, `/thinking`, `/compact`, `/trim`, `/scrollback`, `/edit`, `/copy`, `/copy-last`, `/remember` |

The registry declares each command’s opener or chat handler.
The [Home controller](../../../apps/cli/src/render/tui/home-controller.ts)
routes landing actions locally. See [Home’s typed command behavior](home.md#typed-slash-words-and-help-at-the-landing-mvp-8-step-5-2026-11-23).

### 1.4 The palette's order and rules

The order is **intent order, not alphabet** ([ADR-0145 §7](../../decisions/0145-the-cli-has-one-surface-language.md#7-the-registry-is-one-table-that-orders-the-palette)). A placement has a **group** of its surface and a **rank**, unique inside the group; a surface lists its commands by group order, then rank (`commandDefinitionsOf`).

| Surface | Groups, in order (`CommandGroup`) |
| --- | --- |
| `home` | Work (`work`), Set up (`setup`), Check (`check`), End (`end`) |
| `standalone-chat`, `home-chat` | Model and behaviour (`model`), Context (`context`), Inspect (`inspect`), Take away (`takeaway`), End (`end`) |

The exact order, command by command, is pinned by `HOME_ORDER`, `CHAT_ORDER` and `HOME_CHAT_ORDER` in [`repl-registry.test.ts`](../../../apps/cli/src/commands/repl-registry.test.ts) and is not copied here. The palette draws no group heading, only a blank row between groups where the rows allow; the Home's `/help` popup is the one place that writes the Home's four group names.

- **The first row touches the prompt.** On the Home the list opens under the prompt and reads top to bottom; in a chat it opens above the prompt and reads bottom to top (`↑` is the next entry). `/exit`, last in every order, is the row **farthest** from the prompt. There is no wrap-around, and `Home`/`End` jump to the first and the last entry in list order.
- **`/` then `Enter` never leaves.** The palette opens on the **first enabled row** (`openPalette`): `/resume` on a Home with a saved session, otherwise `/run`; `/providers` leads a Home with no usable connection; `/models` in a chat. `/exit` runs only when selected on purpose.
- **`/exit` is last**, and `/clear` (Home) or `/cancel` (chats) stands just above it.
- **A command that cannot act is dim, with its reason, never hidden.** Today that is `/clear` on the bare Home (`no conversation to clear`) and `/resume` with nothing saved (`nothing to resume`). The arrow keys skip a dim row, and `Enter` on one says `/<name> is unavailable: <reason>.` and runs nothing. Availability reads cached state only, and an unknown fact reads as enabled.
- **A typed query** ranks an exact name, a name prefix, a name containing it, then a description containing it, each tier in declared order. `/clear`, `/cancel`, `/compact` and `/exit` come last inside a tier; with `/trim` they are never highlighted unless the query begins their name.
- **A command the surface does not offer** answers one line that names the surface that has it and opens nothing (`homeOnlyPointer`). A stand-alone chat says how to reach it (`/<name> is available from the Home: start Relavium without arguments.`); the Home-hosted chat only names it.
- **One source for the words.** The palette, `/help` and the unknown-slash hint are derived from the same placements (`commandsOf`, `formatReplHelp`, `replCommandList`), so they cannot disagree.

## 2. The key-hint grammar

Every hint line is built by [`legend.ts`](../../../apps/cli/src/render/tui/legend.ts) ([ADR-0145 §3](../../decisions/0145-the-cli-has-one-surface-language.md#3-the-legend-grammar)). A screen builds its legend from the constants its key handler matches, so a hint cannot name a key the handler ignores.

| Rule | Grammar | Example |
| --- | --- | --- |
| Keys | A letter, a digit, a Ctrl chord and an Alt chord are **bracketed**. The universal keys are plain: `Enter`, `Esc`, `Tab`, `Shift+Tab`, `Space`, `Backspace`, `Del`, the arrows, `PgUp`/`PgDn`, `Home`/`End`. One function, `keyToken`, decides, sentences included | `[d] withdraw`, `Enter apply` |
| Several keys, one effect | Joined by ` / `, or by `, ` when a key already holds a slash | `↑/↓, PgUp/PgDn select` |
| Verb | A lower-case imperative that states the effect; no full stop. A key of an approval's answer row keeps the capitalised word of its family ([ADR-0145 §4](../../decisions/0145-the-cli-has-one-surface-language.md#4-approval-words)) | `[Ctrl+Y] Allow once` |
| Count | In parentheses after the verb | `[Ctrl+C] exit (twice)` |
| Separator | One, ` · `, on every row | `Enter apply · Esc close` |
| Text | A status, a reason, a position or live text between the keys is a `LegendText`, at full intensity on decision cards | `Notice 1–17 of 60 · PgUp/PgDn read` |
| A locked key | The verb is followed by `(wait)` in the same text. Decision cards keep it readable. Set by a surface from its guard only (`waitMark`); nothing reads it back from a label | `[Ctrl+Y] Create them (wait)` |
| The key that leaves | **Last**, with its effect written. `exit` is a required argument of `legend(items, exit)`, built by one of four constructors | below |

Keys are drawn in a role: `strong` by default, `ok` for an answer that allows, `danger` for one that denies or destroys, `warn` for a stop. The shared decision legend uses full foreground for verbs, text, separators and wait marks. Other surfaces may dim them.

### 2.1 The required exit label, four classes

The class belongs to the pair (surface, state), not to the surface. `Esc` and `Ctrl+C` never approve.

| Class (`exitKey.`) | Meaning | Words | Used by |
| --- | --- | --- | --- |
| `close` | Nothing changes | `Esc close` | The palette, a picker, a popup's first step |
| `step` | Back one level | `Esc back` | A popup's later step, a detail to its list, the inspection popup to its approval |
| `decide` | Rejects and stops; the consequence is stated as a fact (role `warn`) | `Esc stops the turn` | The approval, the agent's question, the checkpoint |
| `leave` | The surface closes and the work or the state stays | `Esc leaves it running`, `Esc leaves it pending` | The run view, a gate card |

### 2.2 Builders

| Function | Use |
| --- | --- |
| `legend(items, exit)`, `legendSpans` | The text, and where its keys, verbs, texts and separators are, so a view colours a key by role and never by guessing from the text |
| `legendItems`, `keyHint` | Items with no exit: a hint beside a row, a card's first answer row |
| `fitLegend(required, optional, exit, columns, width)` | Drops the optional items of the lowest priority first; the required items and the exit are never dropped |
| `legendRows(items, exit, columns, width)` | For a refusal on a terminal too narrow for one row: cut **between** items, never inside one |
| `inertLegendText(text)` | Untrusted text (a file name, a command) drawn inside a legend: a ` · ` becomes ` - ` and a bracketed key token becomes parenthesised, lookalikes included |

### Editing a single value

In a native text or password prompt, the inverse cell marks the insertion point even before the first character. Left and Right move by grapheme. Home and End move to the ends. Backspace removes the preceding grapheme and Delete removes the following one. A paste inserts one edit at the cursor. If the field refuses an edit, it preserves the value, names the remedy and blocks submission until correction or cancellation. A Meta shortcut leaves the field open.

Long ordinary lines mark hidden ends and show the cursor position among insertion points. A password shows at most 32 markers with the caret relative to that window. A resize clears a password. Esc follows the displayed Back or Close action. Ctrl+C cancels the flow.

## 3. The glyph table

[`glyphs.ts`](../../../apps/cli/src/render/tui/glyphs.ts) holds **30 roles**: 16 statuses and 14 shapes ([ADR-0145 §5](../../decisions/0145-the-cli-has-one-surface-language.md#5-the-visual-language)). Every status table, selection marker, scroll marker and tool marker reads it, and `glyph-table-only.test.ts` holds the rest of the non-test source to a reasoned allow-list of symbol characters.

- **A status carries a word.** The glyph is never the only carrier of a state (`wordOf`); a shape carries none. A surface with a more exact word keeps it and takes only the glyph.
- **Two forms.** The Unicode glyph is the default; the plain ASCII form is drawn exactly when **colour is off** (`NO_COLOR`, `--no-color`, `FORCE_COLOR=0`). Nothing reads a locale (Phase 2.6.L). A view picks the form with its `color` prop (`glyphOf(role, ascii)`), or runs a pure model inside `withGlyphForm(!color, …)` so the layout is measured on the form drawn. The mapping is by role, never by text.
- **Plain forms** are printable ASCII, at most three columns, distinct from each other except the declared sharing groups, and never a key label (the legend brackets keys). A status list gives its glyph one column, or two in the plain form (`statusCell`).

### 3.1 Statuses

| Role | Glyph | Plain | Word | Tone |
| --- | --- | --- | --- | --- |
| `completed` | `✓` | `ok` | completed | green |
| `failed` | `✗` | `x` | failed | red |
| `paused` | `‖` | `\|\|` | paused | yellow |
| `cancelled` | `⊘` | `/` | cancelled | gray |
| `skipped` | `⊘` | `/` | skipped | gray |
| `running` | `◐` | `~` | running | cyan |
| `starting` | `◌` | `..` | starting | cyan |
| `pending` | `○` | `o` | pending | gray |
| `ended` | `○` | `o` | ended | gray |
| `currentStep` | `◉` | `@` | current | cyan |
| `retrying` | `↻` | `r` | retrying | yellow |
| `held` | `◇` | `<>` | held | yellow |
| `warning` | `⚠` | `!` | warning | yellow |
| `stopping` | `■` | `#` | stopping | yellow |
| `answered` | `●` | `+` | answered | green |
| `pinned` | `★` | `P` | pinned | yellow |

`cancelled`/`skipped`, `pending`/`ended` and `selection`/`yourTurn` share one glyph and one plain form on purpose (`SHARED_GLYPH_ROLES`): they read apart by their words or by their surface. A mark that is its own word is written once (`ok`, not `ok ok`: `markWithWord`). Every status role is blanked in author text (§3.3).

### 3.2 Shapes

| Role | Glyph | Plain | Draws | Blanked in |
| --- | --- | --- | --- | --- |
| `railLine` | `╌` | `.` | The rail of a popup's steps | author text |
| `heavyRule` | `━` | `=` | The sheet's rule | author text |
| `thinRule` | `─` | `-` | A card's, a frame's, a sheet title's and a popup edge's rule | author text |
| `selection` | `›` | `>` | The one selection marker; the selected row is also bold and inverse | author text, transcript rows |
| `yourTurn` | `›` | `>` | The margin mark of the person's turn (bold) | author text, transcript rows |
| `toolCall` | `▸` | `->` | The margin mark of a tool call | author text, transcript rows |
| `modelSwitch` | `⇄` | `<->` | The model-switch marker | author text, transcript rows |
| `moreAbove` | `▲` | `^` | `▲ N more` | never: ordinary text |
| `moreBelow` | `▼` | `v` | `▼ N more` | never: ordinary text |
| `bullet` | `•` | `*` | The chosen dot of a choice, `(•)` | never: ordinary text |
| `caret` | `█` | `_` | The text caret of a field the host draws | author text |
| `activeBar` | `▌` | `\|` | The bar that heads the active step of the run view | author text |
| `media` | `◆` | `&` | The lead of a produced media deliverable's line | author text |
| `pencil` | `✎` | `e` | The question card's own-answer row, a proposed patch's line | author text |

**Not in the table**: the Braille spinner and seven lead-in glyphs (`📎 ✨ ⟳ ✂ ✻ ✎ ⧗`, each beside its own sentence) are allow-listed with a reason and have no plain form until Phase 2.6.L. The pencil's plain form is in the table, but the surfaces that draw `✎` still write it themselves. Retired and still blanked: `⏸` (now `‖`), the Home's `▶` (now `◐`), the native prompt's `❯` (now `›`).

### 3.3 Host glyphs

A glyph the host draws as a status or a marker must not be reproducible by text an author or a model wrote where it is drawn next to the host's own. The core owns its refusal set (`HOST_GLYPH` in `packages/core/src/tools/ask-user.ts`: the box-drawing block `U+2500`–`U+257F`, `›`, `✎`, `█`); the CLI's sets contain it, and `host-glyphs.test.ts` calls the core's refusal and fails when it refuses something the CLI set does not blank. Why, and what each set protects: [ADR-0145 §5](../../decisions/0145-the-cli-has-one-surface-language.md#5-the-visual-language) and [§6](../../decisions/0145-the-cli-has-one-surface-language.md#6-the-speaker-marker); the argument is not restated.

| Function | Blanks (to a space, one column for one) | For |
| --- | --- | --- |
| `blankHostGlyphs` | The box-drawing block, the glyph of every role not marked `hostBlanked: false`, and the retired glyphs | Author text drawn inside a host card (a gate's message, an MCP consent's subject) |
| `blankHostShapes`, `blankHostMarks` | The parentheses of the host's choice marks, `( )` and `(•)` (in the plain form `( )` and `(*)`), and in the plain form a leading `>` before a digit or a space. `blankHostMarks` runs `blankHostGlyphs` first | Model text beside the question card's marks |
| `blankMarkerGlyphs` | Only `›`, `▸` and `⇄` (the roles marked `guarded`) | The chat's drawn rows of text that is not the host's. `/copy`, `/edit` and `/scrollback` keep every byte |

The three `hostBlanked: false` roles (`▲`, `▼`, `•`) are shapes that are also ordinary text, so an author's bullet list and a path holding a triangle are left alone.

## 4. Frames

### 4.1 The sheet frame

A sheet opens with **one rule**, built by `sheetRule(label, clock, width)` in [`sheet-frame.ts`](../../../apps/cli/src/render/tui/sheet-frame.ts): `━━ <label> ━━━━━ waiting 0:41 ━━`. Its sides are open (a tray, not a box). Without colour the heavy rule is `=` and the thin rule `-`, so the two stay apart. The rule is yellow for a decision and cyan for the agent's question. Under it come a title line, the body and two key lines whose `Esc` effect is always written ([ADR-0147 §1](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md#1-the-frame)).

| Card | Rule label | Clock |
| --- | --- | --- |
| Approval (a file edit, a command, a network, OS or MCP action) | `Approval needed · <mode> mode` | yes |
| The agent's question | `Question from the agent · not an approval` | yes |
| The continue checkpoint | `Checkpoint` | yes |
| The run gate and the budget gate (on the Home) | `Waiting for you`, then `Run gate` once nothing waits | only while it waits |
| The exit guard (on the Home) | `Leaving the Home` | none |

**The exception:** the MCP consent card of a hosted leg is drawn by the native chord card and keeps that card's own frame and its `(wait)` marks.

**The wait clock** is display state: it is in **no snapshot** and **no guard reads it**, so the measured-frame acknowledgement and every dwell are untouched by a tick ([ADR-0147 §2](../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md#2-the-wait-clock-is-display-state-and-it-is-not-in-any-snapshot)).

| | Alternate screen | Inline |
| --- | --- | --- |
| Text | `waiting 0:41`, then `waiting 2m`, `waiting 1h 07m`, `waiting 1d 03h`, `waiting 99d+` | `waiting since 14:05`; `waiting since Nov 25 14:05` for an earlier day; `waiting since Nov 25 2026` for an earlier year |
| Repaint | One `unref`'d one-second timer owned by the sheet's host, drawn only when the quantised text changed | None: nothing repaints on a timer |
| Width | The rule reserves `WAIT_CLOCK_COLUMNS` (26) for the widest form, so a tick never changes the rule's geometry | The same |

Where a lockout holds a key, the card's legend draws it at normal intensity with `(wait)` (§2). The guards, their constants and the answer chords are [chat-session.md](chat-session.md#the-sheet-frame-and-the-wait-clock-mvp-11-unit-8-2026-11-27)'s.

### 4.2 The popup

A popup is the surface of a command the user started ([ADR-0148](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md)). It is built by [`frame-model.ts`](../../../apps/cli/src/popups/frame-model.ts) and [`geometry.ts`](../../../apps/cli/src/popups/geometry.ts) and drawn in one overlay slot ([`popup-slot.tsx`](../../../apps/cli/src/popups/popup-slot.tsx)).

| Part | Content |
| --- | --- |
| Top edge | A thin rule that carries the command's name on the left and the origin on the right (`from Home`, `from chat`, `first run`, `from /workflows`); a popup of more than one step adds `step 2 of 3` |
| Rail | Only for more than one step: `✓ done ╌╌ ◉ current ╌╌ ○ to come`, each glyph from the table |
| Body | A list, a form or a report, in one of four states: loading, empty, error, overflow ([ADR-0148 §5](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md#5-states-and-stacking)) |
| Legend row | Always ends with the way back (`Esc close` on a first step, `Esc back to Home` on the Home's management popups, `Esc back` and `[Ctrl+C] close` after a first step); a live notification replaces the keys and still ends with the way back |
| Bottom edge | A thin rule |

The sides are open, with one blank column of margin inside each side, so the frame has no border glyph to read on every line.

| | Alternate screen | Inline (the accessible mode) |
| --- | --- | --- |
| Placement | An absolutely positioned box over the body, centred | A framed block that **replaces the body** |
| Size | `min(columns − 2 × margin, 76)` columns, margin 6 for 80 to 99 columns and 8 from 100 (68 at 80); at most 21 rows | The whole live region stays at most `rows − 1` lines; lists windowed to 10 rows |
| Opacity | Every row is padded with spaces to the frame's width | n/a |
| Backdrop | Everything but the slot is dimmed with colour on; the popup's own cells never are | None |
| Floor | Below 80×24 a notice with the way back replaces the popup | The same |

The slot is the last child of a host's root and the **only absolutely positioned node** in the CLI (`popup-absolute-only.test.ts`); `backdrop-dim.test.tsx` checks every cell. Keys: `↑/↓` select; `Enter` goes to the next step or applies; `Esc` goes back one step and closes on the first; `Ctrl+C` closes the whole popup, or first disarms an armed confirmation line ([ADR-0148 §3](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md#3-keys-and-answers)), and arms no exit window; neither confirms anything. A popup opens only on the user's command, between turns, with no card or sheet open (the first-run provider setup is the one exception); a sheet that arrives closes it unanswered; it writes nothing into the transcript or the Home's notice, the model-switch marker excepted ([ADR-0148 §2](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md#2-opening-ownership-and-what-a-popup-may-cover) and [§6](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md#6-the-residue-rule-and-its-exception)). What each Home popup shows is [home.md](home.md#the-homes-management-popups-mvp-11-unit-8-2026-11-27)'s; `/mode` is [chat-session.md](chat-session.md#the-mode-popup-mvp-11-unit-8-2026-11-27)'s.

### 4.3 The inspection popup

The approval's full view (`[v]`) is a **large popup that belongs to the sheet**: `min(columns − 2, 132)` by `rows − 1` (78 × 23 at 80×24), drawn in the flow in the body's place. `Esc` and `[b]` step back and never reject; the approval stays pending underneath. Read-only `/details` and inspection from a transcript tool call instead use the shared centred overlay slot in the alternate screen, leaving the conversation visible behind them; inline they replace the live region. Their pages, keys, locks and geometry are [chat-session.md](chat-session.md#the-full-view-and-the-tool-details)'s and [ADR-0148 §7](../../decisions/0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md#7-the-inspection-popup-the-full-view-and-details)'s.

### 4.4 The Runs screen

The one screen the Home keeps for browsing runs: two tabs, **Active** and **History**, this directory's runs by default (`[a] all`). It is the code's `tab-host`, entered from the landing or the work page, and `Esc` goes back one level or closes it. Its keys, rows and budgets are [home.md](home.md#the-runs-screen-active-and-history-mvp-8-step-4-2026-11-23-narrowed-in-mvp-11-unit-8-2026-11-27)'s.

## 5. The chat grid

The interactive chat draws on the Home's grid: a **margin** on the left that belongs to the host, and a **content column** that holds every word a person or a model wrote. The margin is 6 columns from 80 to 99 and 8 from 100; the content column is `min(96, columns − 2 × margin)` wide, so 68 at 80. Prose wraps at 84 columns even on a wider grid ([`chat-grid.ts`](../../../apps/cli/src/render/tui/chat-grid.ts)). A row's mark is data the host sets from a closed set (`MarginRole`: `yourTurn`, `toolCall`, `modelSwitch`, `agent`, `notice`), never a character of its text, so nothing a model or a person wrote can stand where the host's mark does. In the full-screen renderer the person's turn has `›` (`>` without colour) and a tool call has `▸` (`->`); the inline renderer writes the words `you`, `agent`, `tool` and `note` instead.

Because a terminal can draw a character wider than the layout counted, the text of a person and a model is changed on its way to the screen, before the layout, and a full-screen cell clips to one row; the three marker glyphs are blanked in those rows (§3.3). The widths, the wrapping, the blank rows, the screen's treatment of text and the copy documents are [chat-session.md, "The transcript grid"](chat-session.md#the-transcript-grid-mvp-11-unit-9-2026-11-27); the decision and its accepted limits are [ADR-0145 §6](../../decisions/0145-the-cli-has-one-surface-language.md#6-the-speaker-marker) and its note of 2026-11-27.

## 6. Money and number notations

[`notation.ts`](../../../apps/cli/src/render/notation.ts) is the one place human text writes money, time, identifiers and paths; its functions are pure, and a surface that wants a path or a clock passes it in ([ADR-0145 §8](../../decisions/0145-the-cli-has-one-surface-language.md#8-notation)).

| Family | Function | Reads | Rule |
| --- | --- | --- | --- |
| Money: a spent amount | `formatUsd` | `$0.1235` | Four fractional digits, rounded half up on the integer |
| Money: an amount authorised, capped or held | `formatUsdExact` | `$0.0500`, `$0.05000001` | Four to eight digits, **never rounded**: display must not understate what a person authorises |
| Money: a price | `formatPrice`, `formatPricePair`, `pricePhrase` | `$3 per M`, `$3 / $15 per M` | Input first, under a header that says which; units `M`, `image`, `second` |
| Money: raw micro-cents | The integer itself | `300000000` | Machine output and the one flag that takes it (`--approve-amount`); never in human text |
| Time | `formatDuration`, `formatElapsed` | `1m04s`, `1h01m` | A completed span; a live counter in whole seconds |
| Time | `formatAge`, `formatTimeUntil` | `5m ago`, `in 5m` | More than a minute ahead of the clock is `in the future` |
| Time | `formatDate`, `formatClock`, `formatDateTime` | `2026-11-24 09:05 UTC` | UTC, with the zone said |
| Identifier | `shortId` | The first 8 code points | Only where an id is a label; never where a person types or compares it |
| Path | `displayPath` | `src/app.ts`, `~/…` | Project-relative, or from `~`, or as given when it is inside neither |
| Path | `directoryLabel`, `cutPathNames`, `cutPathLead` | `~/acme-web`, `…/app` | The working directory as one short label, cut by names |

Three money notations exist and no more: a USD amount, a per-million price and raw micro-cents. Arithmetic is on the integer, never a float; an amount that cannot be shown exactly reads `unavailable`. A path is never sanitised here: the caller sanitises it after the shortening. The sheet's wait clock (§4.1) is its own, in `sheet-frame.ts`.

## 7. Plain, `--json` and one-shot output

| Driver | What the surface language does there |
| --- | --- |
| `--json` | No change to the NDJSON stream, its events or the exit codes: that is the machine contract ([commands.md](commands.md#the---json-machine-output-contract), [ADR-0049](../../decisions/0049-cli-machine-output-contract.md)). Raw micro-cents stay in machine fields |
| Plain (no TTY or `CI=true`), one-shot and `--json` chats | No screen: no popup, sheet, margin, grid or palette. A command that is a popup in a terminal runs the same handler and prints the same text. The `/help` text and the unknown-slash hint these drivers print are derived from the registry and follow its order |
| Shell commands (`Surface = 'shell'`) | May name a subcommand as a remedy. The TUI does not: a remedy there names an action the surface has, bar the reasoned allow-lists of `no-shell-remedy.test.ts` ([ADR-0122 §6](../../decisions/0122-the-home-is-the-interactive-product.md)) |

The human text that changed on scripted paths (glyph retirements, `$3 per M`, `Budget allowance: $0.0420`, the `NO_COLOR` wording of `--help`, the order of `/help`) is listed under **Changed** in [`apps/cli/CHANGELOG.md`](../../../apps/cli/CHANGELOG.md), `[Unreleased]`, "MVP-11". The output modes and the colour precedence are [commands.md](commands.md#output-modes)'s.

## 8. Adding a command, a glyph, a legend or a notation

| You add | Edit | Tests that fail if you forget |
| --- | --- | --- |
| A command | A `CommandDefinition` in `COMMAND_TABLE` ([`repl-commands.ts`](../../../apps/cli/src/commands/repl-commands.ts)): a placement per surface with its group, a rank unique in the group, a one-line description and a class. A `run` over the session, or `opener: 'home'` and an entry in `homeWords` | [`repl-registry.test.ts`](../../../apps/cli/src/commands/repl-registry.test.ts): the fields, a total order, the surface's groups, the pinned order and counts, the pinned class table, the popup bookkeeping (a popup placement is in exactly one of `POPUP_NOT_BUILT_YET` and `POPUP_MODULES`, and its command is in `BUILT_BY`), `/exit` last. [`home-registry-dispatch.test.ts`](../../../apps/cli/src/render/tui/home-registry-dispatch.test.ts): every Home placement has an outcome, and a chat's word is not the Home's. [`palette-entries.test.ts`](../../../apps/cli/src/render/tui/palette-entries.test.ts): the rows. [`no-shell-remedy.test.ts`](../../../apps/cli/src/render/no-shell-remedy.test.ts): no string names a shell command or a `/command` the surface lacks |
| A surface for it | A row in `PRODUCT_SURFACES` and a mounted entry in `surfaces-home.ts` or `surfaces-chat.ts` under [`surface-matrix/`](../../../apps/cli/src/render/tui/surface-matrix/) | [`surface-matrix-completeness.test.ts`](../../../apps/cli/src/render/tui/surface-matrix/surface-matrix-completeness.test.ts): a row that is neither mounted nor listed in `NOT_COVERED_YET` fails. The table is hand-kept and is **not derived from the registry**, so a new command does not fail it by itself |
| A glyph | An entry in `ENTRIES` ([`glyphs.ts`](../../../apps/cli/src/render/tui/glyphs.ts)): one column wide, a plain form of at most three columns, a word and a tone for a status; `hostBlanked: false` only for ordinary text, `guarded` only for a transcript marker | [`glyphs.test.ts`](../../../apps/cli/src/render/tui/glyphs.test.ts): the table is pinned cell by cell, plain forms and glyphs are distinct, widths. [`host-glyphs.test.ts`](../../../apps/cli/src/render/tui/host-glyphs.test.ts): the core's refusal against the CLI set. [`glyph-table-only.test.ts`](../../../apps/cli/src/render/tui/glyph-table-only.test.ts): a symbol character written anywhere else needs an allow-list entry with a reason. [`glyph-form-scope.test.ts`](../../../apps/cli/src/render/tui/glyph-form-scope.test.ts): a read of the form outside `withGlyphForm` |
| A key hint | A call to `legend(items, exit)` with an `exitKey` class | [`legend.test.ts`](../../../apps/cli/src/render/tui/legend.test.ts) and its siblings (`legend-wait`, `legend-rows`, `legend-separator-lookalikes`). [`legend-golden/legend-completeness.test.ts`](../../../apps/cli/src/render/tui/legend-golden/legend-completeness.test.ts): a hint-shaped literal outside the builder fails; list the producer in `producers.ts`. [`legend-golden/legend-golden.test.ts`](../../../apps/cli/src/render/tui/legend-golden/legend-golden.test.ts): a wording change moves the golden, regenerated with `UPDATE_LEGEND_GOLDEN=1`. The key table's own test presses every key it lists |
| A notation | A function in [`notation.ts`](../../../apps/cli/src/render/notation.ts) | [`notation.test.ts`](../../../apps/cli/src/render/notation.test.ts) and [`notation-surfaces.test.ts`](../../../apps/cli/src/render/notation-surfaces.test.ts) |
| A data module | The named list `CLI_DATA_MODULES` in `eslint.config.mjs` and its copy in `tools/lint-fixtures/assert-fence.mjs` | The fence fixture: dropping or adding an entry on one side alone fails |

Also update the page that owns the surface (§ See also), never this page's tables by copying a row there.

<a id="proposed-surface-additions--mvp-5"></a>

## Surface additions — MVP-5

The owning MVP-5 units implement the surface decisions in the following ADRs.
[0151 (instruction files)](../../decisions/0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md),
[0153 (Notes)](../../decisions/0153-relavium-keeps-project-and-global-notes.md),
[0154 (asking in `auto`)](../../decisions/0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md),
[0155 (undo)](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md),
[0156 (OS confinement)](../../decisions/0156-commands-run-confined-by-the-operating-system-where-it-can.md),
[0157 (the type-ahead queue)](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md) and
[0158 (the reviewer)](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md), which apply
[ADR-0145](../../decisions/0145-the-cli-has-one-surface-language.md) to the new surfaces. See the design and acceptance records in
[MVP-5 unit 2](../../roadmap/phases/mvp-5/unit-2-auto-flow.md), [3](../../roadmap/phases/mvp-5/unit-3-instruction-files.md),
[4](../../roadmap/phases/mvp-5/unit-4-notes.md), [5](../../roadmap/phases/mvp-5/unit-5-skills-and-rules.md),
[6](../../roadmap/phases/mvp-5/unit-6-undo.md), [7](../../roadmap/phases/mvp-5/unit-7-input-and-entry.md),
[8](../../roadmap/phases/mvp-5/unit-8-os-confinement.md), [9](../../roadmap/phases/mvp-5/unit-9-reviewer.md) and
[10](../../roadmap/phases/mvp-5/unit-10-settings.md); the milestone is
[mvp-5.md](../../roadmap/phases/mvp-5.md). Unit 2 supplies the mode label and the approval reason and kind rows. Unit 3 adds instructions and
`/context`. Unit 4 adds `/remember`, `/notes` and the inbox count to the chat status. The remaining
rows in the milestone tables follow their owning units. It adds **no surface class, no group and no glyph**: the language stays two
kinds of surface (popup and sheet) plus status segments and notifications, and every new surface exists inline with the same content and keys. Names marked
*(proposed — OD-SLn)* are the smallest reasonable choice where the decisions are silent; the owning unit's design review fixes them, and [the list at the end of this section](#open-decisions-of-this-section) defines each id.

### 1. The registry: counts and classes

For current counts and classes see [§1.3](#13-where-each-command-lives).
The following rows identify the commands introduced by this increment.

| Class and where | Commands added to §1.3's table |
| --- | --- |
| Popup, on the Home and in both chats | `/notes`, `/skills` |
| Popup, in both chats only | `/context`, `/undo` |
| Instant, in both chats only | `/remember` |
| Popup, on the Home only | none new (`/init` gains steps) |

- **No alias.** `/context` is one name: the registry has no alias field, and adding one would touch every lookup; the build must not introduce `/instructions`.
- **Groups.** *Context* (chats) takes `/context`, `/remember`, `/notes`; *Inspect* (chats) takes `/undo` (registry effect `destructive`, an annotation that is never enforced) and `/skills`; the Home's *Work* group takes `/skills` and `/notes`. A dynamic list (a skill's name) never enters the
  palette: `/skills` is one static row whose popup reads its list in the popup's own work.
- **Availability.** None of the five is dim: with nothing to show each popup draws its own empty state (`/undo`: nothing to undo; `/notes`: no notes), so the cached availability context and the "nothing else dims" test are unchanged.
- **Typed where it is not offered.** At the Home's landing the chat-only words answer the existing sentence `<word> works in a chat. Start one, then type it. /help lists the commands.`

### 2. Sheets: what a system asks

Two rows join the sheet-rule table of [§4.1](#41-the-sheet-frame); no other sheet changes, and the answer chords, the guards, the wait clock and `(wait)` are exactly as built. The instruction consent sheet is **the eighth place the system asks** (ADR-0147 counted seven: the approval card, the agent's question, the continue checkpoint, the run gate, the budget gate, the MCP consent card and the exit guard).

| Card | Rule label | Clock |
| --- | --- | --- |
| Approval (a file edit, a command, a network, OS or MCP action) | `Approval needed · <mode> mode`, with `<mode>` one of `ask`, `accept-edits`, `auto` (`plan` shows no card). Widest: `Approval needed · accept-edits mode`, 35 columns, beside the 26-column clock at 80 columns | yes |
| Instruction consent (a system-started question at a session build) | `Instruction files` | yes |

- **The kind-grant confirmation is not a sheet.** `Ctrl+G` on a verify card is the existing two-step confirmation *inside* the approval card (its second step is a card of its own text, [command-permissions.md](command-permissions.md#the-verify-kind)).
- **The escalation card is the command card**, with the ordinary C3 rows and the reason row; it is not a new kind. Both approval variants carry two rows the built cards do not: `Kind:` (a verify command only) and `Asked because: …`
  ([command-permissions.md](command-permissions.md#the-mode-label-and-the-reason-row)), above the key rows, inside the 12-row budget at 80×24 (the command's argument rows give way first).
- **Instruction consent** uses the [source and disclosure rules](instruction-files.md#the-consent-sheet). An example with two origins and no further required pages follows.

```text
━━ Instruction files ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:12 ━━
Read these instructions?
Files give advice to this chat. They grant no permissions.
Approving saves a fingerprint locally. Risky changes can prompt again.
Withdraw later · /context then [t] · [r] revisits skipped files
Project · AGENTS.md · 4.2 KB · ~1,050 tokens · new
Nested · src/api/AGENTS.md · 0.9 KB · ~230 tokens · new
[Ctrl+Y] Approve this text
[Ctrl+N] Skip for now · [v] read the text · Esc skips for now
```

The row's text is repository-origin, so it passes the consent-surface scrub (`<U+XXXX>` for every control and invisible character, key tokens made inert: `inertLegendText`'s rule), and `Esc` and `Ctrl+C` never approve. The exit class is
`decide`: `Esc skips for now`, the consequence stated as a fact. The sheet has **two answers** and no third: `Ctrl+Y` approves, and `Ctrl+N`, `Esc` and `Ctrl+C` skip that version until `/context` `[r]` or restart (remembered for the process, never written to the ledger).

### 3. Popups: what a user asks

[`/settings`](settings.md) uses a bounded integer field and a persistent result in its section under [ADR-0172](../../decisions/0172-settings-edits-operator-preferences-one-row-at-a-time.md).

| Popup | Class and placements | Steps | The legend of the first step, and who owns it |
| --- | --- | --- | --- |
| `/context` | popup; chats | a list of the region's sections and sources, and a detail step for one source (`Enter`) | `↑/↓ select · Enter details · [r] reload · [t] withdraw · [c] copy · Esc close`, and on an auto-accepted row `[a] approve` joins it ([instruction-files.md](instruction-files.md)). `[c] copy` puts the report on the clipboard as text (paths, statuses, counts and fingerprints), never a file's body. At the popup's 68 columns the optional items drop in this order: `↑/↓ select`, `[c] copy`, `[t] withdraw`, `[r] reload`; `Enter details` and `Esc close` never *(proposed — OD-SL1)* |
| `/undo` | popup, a flow; chats | `Check · Confirm · Done` (the rail of §4.2) | the confirmation is answered by `Ctrl+Y` through the popup host's chord guard and by nothing else; `Esc` steps back and `Ctrl+C` closes; neither reverts anything; the Done step persists until closed and is the result: **no transcript line** ([ADR-0155](../../decisions/0155-file-changes-are-snapshotted-and-can-be-undone.md) §6). Its rows use the table's glyphs with their words: `✓ restored`, `✓ deleted`, `✓ moved back`, `⊘ kept`, `✗ failed` |
| `/notes` | popup; Home and chats | Inbox, Project and Global lists; a detail; an edit step; a Done step after a write | [notes.md](notes.md); the detail of a note the model proposed shows `From your words: <quote>`; an edit is a native-prompt text step or the `$EDITOR` hatch, because that flow uses the native text editor. Keys: Inbox `[a]` accept (a global proposal behind an armed `Enter` line), `[n]` dismiss, `[e]` edit; Project and Global `[p]` pin or unpin, `[k]` keep, `[e]` edit, `[m]` move (an armed line), `[d]` or `Delete` delete (an armed `Enter` line, never a single key), `[x]` export this scope, the letter `/workflows` uses for export |
| `/skills` | popup; Home and chats | Skills, Rules, Built-in and optional Import tabs | [skills.md](skills.md) lists the controls. On Home, Enter opens details. In chat, Enter can use or review a skill. Open details with `v` in that case. Use `d` to stop active use and `t` to review withdrawal of a saved approval. |
| `/init` | popup; Home | `Check · Confirm · AGENTS.md · Done` when the skeleton is offered, else unchanged | [commands.md](commands.md#init-and-doctor) |
| `/permissions` | popup | its three added sections, in one list, and the line `Reviewer: off`, `Reviewer: shadow` or `Reviewer: on · <model>` with, when it is not `off`, two plain sentences of risk and how to turn it off (the words are [command-permissions.md](command-permissions.md)'s) | [command-permissions.md](command-permissions.md#permissions-kinds-tools-and-decisions) |
| `/mode` `Risks` step *(MVP-5 unit 9, D103, proposed)* | a step of the `/mode` popup; Home and chats | `Mode · Risks` when `auto` is chosen before its risks are accepted; `Mode · Risks · Confirm · Done` to save `auto` as the startup default | a report read to its end before `Ctrl+Y` arms: `↑/↓ scroll · read to the end to accept · Esc keep <mode>`, then `[Ctrl+Y] accept and use auto · Esc keep <mode>`; the text and the routes are [command-permissions.md](command-permissions.md#the-acceptance)'s |

`/doctor` and `/cost` gain **rows, not steps**: `/doctor` an `Instructions` section, a `confinement` row and the reviewer diagnostics ([commands.md](commands.md#init-and-doctor)); `/cost` a `Reviewer` line with the calls the reviewer made and their price ([chat-session.md](chat-session.md#9-the-reviewer-in-a-session)). Neither adds a surface.

Every popup keeps the rules of §4.2: opened only by the user's command, between turns, with no card or sheet open; written into neither the transcript nor the Home's notice (the residue rule, with the model-switch marker as its one exception; `/undo` adds none: [chat-session.md](chat-session.md#6-undo-in-a-session)); a sheet that arrives closes it unanswered; below 80×24 a note replaces it. A popup that shows repository or note text uses the
consent-surface scrub, **not** the display sanitiser (S14).

### 4. The status line

The chat's status line ([`status-line.ts`](../../../apps/cli/src/render/tui/status-line.ts)) has a 74-column budget at 80 columns and **it is full**: a typical line (`anthropic · claude-sonnet-4-6 · auto mode · 12 turns · $0.1234 · ctx 18% used`) is
77 columns before anything is added, and the ladder already drops the turns for it. The Home's line is unchanged.

**Two segments are added to the chat line only**, after the existing ones. **No segment is added for OS confinement or for the reviewer**: each is a fact about commands, stated where commands are decided (the card, `/permissions`, `/mode`, `/doctor`) and never as a second source that could drift from the card.

| Segment | Reads | Shown when | Wide form |
| --- | --- | --- | --- |
| `instr <n>` | the number of instruction sources loaded (`session:context_loaded.instructions.sources`) | at least one source was loaded or skipped (it is **absent** in a directory with no instruction file, and under `--no-instructions`) | `instr <n> · <tokens>`: the instruction tokens in [the compact notation](#5-the-compact-token-notation), as a segment of its own (`instr 3 · 7.4k`). *Wide* means the whole line fits with it; there is no column threshold |
| `notes +<n>` | the inbox's pending count | `n > 0` | none |

When a source was skipped, truncated or is pending, `instr` is followed by the `warning` role of the glyph table (`⚠`, plain `!`): `instr 2 ⚠`, `instr 2 !`. The glyph is a **shape marker**, never the only carrier: the same moment's notice line and
`/context` carry the words ([chat-session.md](chat-session.md#3-notice-lines-a-closed-set)). §3 says a status carries its word; this marker is not a status cell, and whether the unit writes words instead (`instr 2 (1 skipped)`) when the width allows is open *(proposed — OD-SL2)*. **This page is the one home of the segment's strings and widths**: [instruction-files.md](instruction-files.md), [chat-session.md](chat-session.md) and the unit plans link here and do not restate them.

**The line, in order:** `<provider> · <model> · <mode> mode[ · effort <e>] · <turns> · <cost>[ · ctx <p>% used][ · instr <n>[ · <tokens>]][ · notes +<n>]`.

**What it gives up, first to last** (the new `StatusPart` names are `instrTokens`, `instr` and `notes`; the rest are the built ones). [Unit 3](../../roadmap/phases/mvp-5/unit-3-instruction-files.md) fixes `instr` as the first whole segment to go and unit 4 puts `notes +<n>` right below it, so **neither displaces a signal the line already had**:

| Step | Gives up | Why here |
| --- | --- | --- |
| 1 | `instrTokens` (`· 7.4k`) | the figure is in `/context`; the segment says the fact |
| 2 | `instr` | a standing fact, also in the notice line, `/context` and `session:context_loaded`; **the first whole segment to go** |
| 3 | `notes` | the inbox is also in the notice line (`note proposed · /notes to review`) and in `/notes`; a new segment gives way before `turns` and `ctx` |
| 4 | `turns` | as built |
| 5 | `context` (`ctx <p>% used`) | as built |
| 6 to 10 | the cost's short form, the model cut in its middle, the provider cut, then the last resort | as built |

**What it takes back** after the ladder, each while the line still fits and the cost is in a form its caller wrote: `context`, `turns`, `notes`, `instr`, `instrTokens` (the reverse of the loss order; `RESTORE_ORDER` grows from
`['context', 'turns']`). The mode word and the effort are never cut or dropped, as built. **Computed from this model for ASCII values** (an illustration, not the shipped code's output; the unit's tests pin the real widths):

| State | 80 columns (74) | 100 columns (92) | 120 columns (112) |
| --- | --- | --- | --- |
| 3 instruction files, 2 notes pending | `anthropic · claude-sonnet-4-6 · auto mode · $0.1234 · ctx 18% used` | `… · 12 turns · $0.1234 · ctx 18% used · notes +2` | `… · 12 turns · $0.1234 · ctx 18% used · instr 3 · 7.4k · notes +2` |
| 3 instruction files, no notes pending | `anthropic · claude-sonnet-4-6 · auto mode · $0.1234 · ctx 18% used` | `… · 12 turns · $0.1234 · ctx 18% used · instr 3` | `… · 12 turns · $0.1234 · ctx 18% used · instr 3 · 7.4k` |

So at 80 columns with a long model id **neither `instr <n>` nor `notes +<n>` is drawn**: the guaranteed channels for the facts are the notice line when something is notable, `/context`, `/notes` and the event. A short provider or model id, or a wider terminal, shows them.

**Rules.** The line stays one pure model with no clock, disk or keychain read; the controller passes the three new facts in (proposed names `instructionSources`, `instructionTokens`, `instructionsPartial` and `notesPending`, fixed by
the unit), refreshed at a session build or reload and when the inbox changes, never on a render path; no repaint source is added (none above 1 Hz). Every number is formatted by a notation function, never inline; a free string
still goes through `flowLine`.

### 5. The compact token notation

A new function in [`notation.ts`](../../../apps/cli/src/render/notation.ts) *(proposed name: `formatTokensCompact`; the unit fixes it)*, pure, integer arithmetic only (no float division, no `toFixed`), in the **count** family of §6. It exists
for places that have room for a few columns (a status segment); a place that has room shows the exact integer with thousands separators (`7,412`), as `/context` does.

1. Input: a non-negative safe integer. Anything else (a negative, a fraction, `NaN`, a value above the safe range) returns the fixed word `unavailable` ([`AMOUNT_UNAVAILABLE`](../../../apps/cli/src/render/notation.ts)), never a guess.
2. Below 1,000: the integer itself (`0`, `412`, `999`).
3. 1,000 to 9,999: thousands to **one decimal, rounded down**, a trailing `.0` dropped (`1k`, `1.1k`, `9.9k`).
4. 10,000 to 999,999: whole thousands, rounded down (`10k`, `12k`, `999k`).
5. 1,000,000 to 9,999,999: millions to one decimal, rounded down, a trailing `.0` dropped (`1M`, `1.2M`, `9.9M`).
6. 10,000,000 to 999,999,999: whole millions, rounded down (`10M`, `999M`). From 1,000,000,000: `999M+`.
7. `k` is lower case and means 1,000 (never 1,024); `M` is upper case, as in a price per million.

**Rounded down on purpose:** a count shown against a budget must not read as the budget before it is reached (7,999 tokens against an 8,000 limit shows `7.9k`, not `8k`). **This page is the one home of the rule**; [instruction-files.md](instruction-files.md) and unit 3 link here and do not restate it.

| Input | Reads | Input | Reads |
| --- | --- | --- | --- |
| `0` | `0` | `7449`, `7450` | `7.4k`, `7.4k` |
| `999` | `999` | `7999` | `7.9k` |
| `1000`, `1099` | `1k`, `1k` | `9999` | `9.9k` |
| `1100` | `1.1k` | `10000`, `12999` | `10k`, `12k` |
| `999999` | `999k` | `1250000` | `1.2M` |
| `-1`, `1.5`, `NaN` | `unavailable` | `1000000000` | `999M+` |

The estimate behind a token figure is the host's own (the heuristic of [ADR-0096](../../decisions/0096-a-request-is-measured-before-it-is-sent.md)), so the report that shows it says `estimated`; the status segment drops the word for width
*(proposed — OD-SL3)*.

### 6. The attention bell

The rules (when, once per sheet, default on, never in plain, `--json`, one-shot or the inline renderer, one control write, no guard reads it, no support claimed before the experiments) are
[command-permissions.md](command-permissions.md#the-attention-bell)'s. For the surface language: **it is a control write and not a glyph**, so there is no new glyph, no visible state, no `(wait)` and nothing in a frame or a snapshot; the wait
clock's text is unchanged when it rings; and a surface that cannot ring (the inline renderer, a pipe) simply does not, with no replacement text. `[preferences].attention_bell` is the operator's, not a repository's.

### 7. Copy and vocabulary

| Word or form | Rule |
| --- | --- |
| **OS confinement** | the name of the operating-system boundary around a command. **Never "sandbox"**, which already means the expression sandbox, the `sandboxed` file-scope tier and the `run_command` policy ([security-review.md](../../standards/security-review.md#model-context-provenance-notes-skills-and-os-confinement-mvp-5-proposed)) |
| **Notes** (capital N) | what Relavium remembers for a project and for a person. `memory:` in agent YAML is the conversation projection policy and is a different thing; the two words are never swapped |
| **instruction files**, **a skill**, **a rule** | the three kinds of repository text the model is given; the model reads them as **advice**, never as an instruction of the product |
| **the verify kind**, **kind** | the one session grant for a class of command (`Allow this kind this session`); not "family" in any string the person reads |
| **`Asked because: …`** and **`Kind: …`** | the card's reason row and scope row: lower-case clause after the colon, at most 77 columns with the label |
| **` · /context`**, **` · /notes`** | a notice line that has more to see ends with ` · ` and the command that shows it |
| **`<n> messages waiting`**, **`paused`** | The strip shows the count and whether the chat is continuing after a stop, preparing to send or paused. In `auto` the same row discloses when queued work can continue without asking, including before resuming paused messages. Actions belong to the legend for the current state. [Queue behavior](chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs) |
| **`kept`** | an undo row that was not changed because the file changed since; never "skipped" or "failed" for that case |
| **`· reviewed`**, **`Reviewer: …`** | the reviewer ([ADR-0158](../../decisions/0158-a-second-model-may-approve-what-auto-would-ask-and-can-never-refuse-or-grant.md)): the tool-line suffix on a command it let run without a card ; the `/permissions` line (`off`, `shadow`, `on · <model>`); the card's reason `Asked because: the reviewer was not sure` (code `reviewer_abstained`). Words only, no glyph and no colour, and never a status segment |
| **`Risk: …`** | a row under the highlighted `auto` option in `/mode`, one per applicable exposure, visible before selection. The `Risk:` prefix carries the warning in every renderer. [chat-session.md](chat-session.md#4-the-mode-text-when-os-confinement-is-active) owns the strings and their conditions |
| **`From your words: <quote>`** | the label of the quote a model-proposed note carries, in the `/notes` detail; the quote is the person's own typed text, drawn through the popup scrub |
| **`Approve this text`**, **`Skip for now`** | the two answers of the instruction consent sheet. `Approve` is the **gate-family** verb of [ADR-0145](../../decisions/0145-the-cli-has-one-surface-language.md) §4 (the family is Approve, Reject); `Skip` is **not in ADR-0145** and is a **proposed addition to that vocabulary**, recorded by a dated note on the ADR when it is accepted (it is not a permission-family verb) |

The copy rules of §2 apply unchanged: English, lower-case imperative verbs in a legend, ` · ` as the one separator, brackets for chords, and **no shell remedy inside the TUI** (`no-shell-remedy.test.ts` covers every new string).

### 8. Glyphs and keys

- **No role is added to the glyph table** (it stays 30 roles). The status segment uses `warning`; the queue strip uses a number and a word; the bell is not drawn. `glyph-table-only.test.ts` therefore needs no new allow-list entry.

The canonical queue key table also gives the `CHAT_KEYS` entries for `/help`. The help verbs stay independent of the key names. The live interrupt hint names the exit or return to Home. [CHAT_KEYS](../../../apps/cli/src/render/tui/chat-keys.ts)

| Operation | Key | Behavior |
|---|---|---|
| Queue the draft (`send`) | Plain `Enter` | During work with the composer active, admit a non-blank plain draft. |
| Take back the last queue item (`queueRecall`) | `↑` | With the composer active and empty, restore the newest waiting message and its attachments. With no queued message to restore, the usual arrow action applies. |
| Send the paused messages | Plain `Enter` | At an idle, unobstructed empty prompt it sends the waiting messages together and un-pauses after successful submit. With a draft it sends the draft and leaves the queue paused. |
| Stop and continue (`stop`) | `Esc` | From the composer during a model turn, stop the answer and continue waiting messages after it settles. A shell or card stop pauses. Overlay navigation retains its own actions. |
| Manage waiting messages (`queueManage`) | `Ctrl+X` then `q` | Open the first waiting message preview. `[d] Remove message` removes that message. `Esc` returns to the composer. |
| Interrupt, review unsent work or exit (`interrupt`) | `Ctrl+C` | While a turn runs, stop it, pause waiting messages and arm exit for two seconds. When idle and unarmed, review the draft and its attachments first. With no draft or attachments, review a paused waiting group. Only an empty prompt with nothing pending arms exit on the first idle press. |
| Review a discard | `Ctrl+Y` after the review unlocks | Discard only the items named on the current screen. `Esc`, `Ctrl+N` and `Ctrl+C` keep the work. Enter and paste cannot discard it. Neither choice arms exit. |

The busy legend offers `Enter queue`. When messages are waiting and the model runs, it also shows `Esc stop & continue` and `[Ctrl+C] pause` where they fit. The queue shortcut is shown beside the waiting previews when its controls fit. The idle legend offers `Enter send waiting` with an empty draft or `Enter send draft` while typing.
The armed exit hint has priority and gives the pending count before the exit words.

A plain composer `Esc` advances waiting messages after the turn stops. An empty idle `Enter` resumes a paused queue. A combined meta-Return does not submit or confirm a card. [ADR-0170](../../decisions/0170-waiting-messages-form-one-follow-up-turn.md) · [Terminal evidence](../../roadmap/phases/mvp-5/implementation-log.md#u7-terminal-key-evidence)

- **The legend golden** (`UPDATE_LEGEND_GOLDEN=1`) is regenerated once the new legends are final: the approval rule label, the consent sheet's two legend lines, the queue hint, `/context`'s legend and the new rows of `/permissions` and `/undo`.

### 9. Pins (tests the build must carry)

1. The three orders, lengths and classes match the [registry tests](../../../apps/cli/src/commands/repl-registry.test.ts). `/context` has no alias. None of the five commands is dim.
2. Every approval card's rule carries `· <mode> mode`; the widest label fits beside the clock at 80 columns; each reason row is at most 77 columns; with a card of ten rows no row is lost at 80×24.
3. The instruction consent sheet: label, title, rows and the two legend lines byte-exact (`[Ctrl+Y] Approve this text`; `[Ctrl+N] Skip for now · [v] read the text · Esc skips for now`); a file that spells `[Ctrl+Y]` cannot forge a key (scrubbed); the exit class is `decide`.
4. The status line: the ladder's new steps in order (`instrTokens`, `instr`, `notes`, then `turns` and `context` as built), the restore order, the states of the table above at 80, 100 and 120 columns (with the real widths), `instr` absent without a source and under `--no-instructions`,
   the glyph present exactly when a source is skipped, truncated or pending, **no segment for confinement or the reviewer**, and **no new render-path read**.
5. `formatTokensCompact`: every row of the table, the boundaries (`999`/`1000`, `9999`/`10000`, `999999`/`1000000`), an integer-arithmetic mutation, and `unavailable` for every non-integer input.
6. The mounted key tests match §8's state conditions and the real-terminal spike's chosen keys. Chords are bracketed, plain keys stay plain and help describes the hosted chat's return to Home.
7. The popup keys: `/context` (`[r]`, `[a]`, `[t]`, `[c]`), `/skills` (`[u]`, `[d]`, `[a]`, `[c]`, `[t]` on an eligible detail), `/notes` (`[a]`, `[n]`, `[e]`, `[p]`, `[k]`, `[m]`, `[d]` or `Delete`, `[x]`) are each pressed on a mounted popup in the state where they are live; one letter has one meaning on a surface; no key of `/notes` collides with `/workflows` `[x]`, and delete and move are never a single key; the applicable `Risk:` rows of the `/mode` `auto` view match the canonical strings and fit with the choice keys at the popup floor.
8. `no-shell-remedy.test.ts` and the surface matrix (`PRODUCT_SURFACES` rows for each new popup and the instruction sheet, in the alternate and inline renderers, with and without colour, at 80×24 and 100×30) pass.

### Open decisions of this section

| Id | Question | Smallest choice made here |
| --- | --- | --- |
| `OD-SL1` | In what order do `/context`'s legend items drop at the popup's 68 columns? | `↑/↓ select`, `[c] copy`, `[t] withdraw`, `[r] reload`; `Enter details` and `Esc close` never |
| `OD-SL2` | Does the `instr` segment carry words (`instr 2 (1 skipped)`) instead of the warning marker when the width allows? | No: the marker, with the words in the notice line and in `/context` |
| `OD-SL3` | Does a status segment drop the word `estimated` that the report shows? | Yes, for width |

See [ADR-0157](../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md#10-keys-and-evidence) for the pending key evidence and [unit 9](../../roadmap/phases/mvp-5/unit-9-reviewer.md) for `OD-U9-11`. The drafting-pass choices that need the maintainer are in [Awaiting the maintainer](../../roadmap/phases/mvp-5.md#73-awaiting-the-maintainer).

## See also

| Page | Owns |
| --- | --- |
| [home.md](home.md) | The Home: the landing and the work page, its popups, the Runs screen, typed slash words, the cards |
| [chat-session.md](chat-session.md) | The chat: the transcript grid, the sheets' guards and the wait clock, the mode popup, the full view and `/details` |
| [commands.md](commands.md) | The shell commands, the output modes, the colour precedence, the `--json` contract |
| [accessibility.md](accessibility.md) | The full-screen renderer's trade-off and the inline renderer, the accessible mode |
| [command-permissions.md](command-permissions.md) | The command card and `/permissions` |
| [markdown-rendering.md](markdown-rendering.md) | How a reply's markdown is laid out in the content column |
