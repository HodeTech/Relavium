# MVP-12 unit 1 — Terminal layout, controls and accessibility

> [Development results](results.md#entry-decisions-and-shell) · Plan dated 2026-12-14. [Phase](../mvp-12.md) · [Pastel colours](palette.md) · [Reading the conversation](transcript.md) · [Glossary](../../../glossary.md)

A person should be able to find the active input, identify a failure, read every
choice and leave safely with a keyboard. The same tasks must work with colour
disabled. Test the smallest supported screen first. The visual changes below
apply to both chat hosts, the Home, Runs, the first run and management flows.
They are implementation targets. The [current surface language](../../../reference/cli/surface-language.md)
and [accessibility reference](../../../reference/cli/accessibility.md) describe the build.

## What to change first

| Order | Change and reason | Evidence to carry forward |
| --- | --- | --- |
| 1a | Capture one decision, one long turn and one field in each renderer. Protect inline output before changing layout. | S03 §§2–3, S10 P0-2 to P0-4, U06 A-01/02/08/09/10/14/15 |
| 1b | Introduce one table of named styles and one legend painter. Convert all decision keys together. | U03 V-01/03/08/09/10/11/14/16/17, U06 A-06/07, U07 DS-01/02/04/09, S07 §§2–6, S08 §§3–8, typography F3/6/8/13 |
| 1c | Fit before drawing. Use the same width for measurement, layout, navigation, selection and acknowledgement. | U03 V-04/07/12, U06 A-04, U07 DS-05/08, S08 §2, S10 P1-2/6, typography F7/9 |
| 1d | Give native fields a visible editing position with the existing secret boundary intact. | U04 U-01/02/11, U06 A-03/12 |
| 1e | Make the improvements observable across actual hosts and maintainable as screens arrive. | U03 V-15, U07 DS-03/06/07/10, U02 IA-13, S07 §§5–7, S10 P1-12, P2-7/8/9, P3-1/6/7, typography F17/18 |

Use `apps/cli/src/` as the base for paths below. Keep framework-free data in
the existing [CLI renderer](../../../../apps/cli/src/render/tui/), including
its lint boundary. No new package, runtime dependency or change to model input.
Make a separate shared-config change only for an agreed operator preference.
Coordinate geometry and answer keys with unit 6 before changing any approval
frame. The review tier follows what each increment touches.

## 1a. Decide the display before taking over the terminal

Today [render-mode.ts](../../../../apps/cli/src/render/render-mode.ts)
selects the alternate screen from output mode, flags and configuration.
[Global options](../../../../apps/cli/src/process/options.ts) choose colour
separately. The test-only `force-color.ts` and `force-no-color.ts` change
the environment before imports. A component test in either environment
cannot establish the behaviour of a packaged CLI with conflicting flags.

Resolve capabilities once at the CLI boundary. Pass the result into
`commands/chat.ts`, `home/drive-home.tsx`, `render/tui/chat-ink.tsx`,
`commands/standalone-native-flow.ts` and the Settings effective-value view.
Choose the transcript bound before seeding the store. Retain the render/store
agreement assertion. The same decision must reach startup, suspend, resume,
a model switch and teardown.

| Inputs, in priority order | Required result and negative test |
| --- | --- |
| Non-interactive driver, CI, redirected stream or machine output | Preserve the selected driver's existing contract. No screen setup, display advisory on machine stdout, palette, mouse, bell or new escape bytes. |
| Interactive terminal explicitly unable to position the cursor, including `TERM=dumb` or `unknown` | No raw Ink mount. Offer a short plain instruction to use a capable terminal or `relavium --help`. Leave the shell usable. Never turn pending private input into piped chat. Test even with `--color`. |
| Missing terminal description | Treat support as unverified. A host with verified console capabilities may use a supported renderer, including Windows without a Unix `TERM`. Otherwise use the plain advisory. No active terminal query that consumes keystrokes. |
| Capable interactive terminal | `--no-alt-screen` wins, then operator preference, then the existing default. Inline keeps native scrollback. Only alternate screen chat with mouse enabled can capture the pointer. Copy-on-select depends on that decision. |
| Colour on a capable terminal | Explicit colour flag wins, then nonempty `NO_COLOR`, then `FORCE_COLOR=0` or `false`, then default. Only when enabled, resolve a supported palette. Verify emitted bytes from real process starts, including `NO_COLOR=1` with `--color`. Use scoped renderer styles. Do not mutate process-wide colour state during a mount or import an undeclared transitive dependency. |
| Host shapes | Use plain forms when colour is off or the locale/code page is known to lack UTF-8 support. Exercise `LC_ALL=C`, `C.UTF-8`, a non-UTF-8 Windows console and CJK width settings. Preserve user text. Make `--no-color` the documented fallback for ambiguous host glyph widths. |

In the plain host form include the spinner, keyboard arrows, separators,
ellipsis, attachment, suggestion, refresh, cut, reasoning, edit and wait
lead-ins. Use words such as `Up/Down`, `File` and `Working` when a symbol is
ambiguous. Size the actual form before wrapping. Keep the single
`glyphs.ts` table, intentional sharing declarations and host-glyph tests.
A colour-free interactive screen can still use weight and inverse. An
escape-free advisory cannot.

### Quiet output and notices

- Both chat drivers schedule ticks. [The store](../../../../apps/cli/src/render/tui/chat-store.ts)
  also coalesces token updates, observes queued work and expires confirmations.
  Separate cosmetic ticks from those duties. Inline shows a static activity
  word and `waiting since HH:MM`. Flush real changes, including the last token
  and removal of the busy row. Keep guards on their own monotonic clock.
  During ten seconds without new content, expect zero animation writes.
  Expiry of an actual available choice is a state change. Test the expiry
  even with animation disabled.
- When input moves to a sheet, print one short inline announcement per new
  question, for example `Approval needed · waiting since 14:05`. Identify it
  by the request and step, so repaint, resize and rejected input do not
  announce it again. Keep the announcement out of the model, saved messages,
  copy and machine streams. Read the decision, target, scope and keys in that
  order. No inline bell or desktop notification.
- A transient success must yield to a warning and never replace a decision
  key. Preserve the queue order and visibility rules of
  [notifications.ts](../../../../apps/cli/src/popups/notifications.ts).
  Keep inline feedback readable until the next deliberate interaction,
  preserving the actual exit key. For alternate screen, retain a short
  transient success and put consequential results on the owning result page.
  A held key, a background tick or a stale completion cannot dismiss it.
- Reduced motion skips the Home slide and uses static progress markers.
  Keep it independent of colour. The setting belongs to [unit 7](access.md). For ordinary
  motion, schedule frames on actual renderer cadence. Instrument the
  `home-pages.ts` four-step transition and the driver frame limit first.
  If 40 ms steps are coalesced, use two delivered positions at the existing
  frame pace, then settle, keeping the transition within 200 ms on the test
  clock. Navigation and interruption take precedence over animation.
- Handle complete legacy X10 mouse reports as consumed and inactive in the
  terminal input decoder. Exercise fragmented reports, ordinary typing,
  paste and an adjacent real Escape. Do not drop ordinary bracket text or
  dispatch a legacy report as a selection. Test raw-mode restoration on
  supported exits and suspended editors. Document recovery after an abrupt
  disconnect in the terminal guide, including `reset` or `stty sane` for a
  local POSIX shell after the application has exited.

## 1b. Paint by meaning

Start with `render/tui/projection.ts`, `sheet-lines-view.tsx`,
`tool-review-view.tsx`, `question-card-view.tsx`, `markdown-text.tsx` and
`syntax-palette.ts`. Add a pure role lookup beside `glyphs.ts`. Feed the
selected form and colour capability to the renderer once per root. Migrate
leaf properties incrementally. Keep pure projections free of React, Ink,
Node and terminal escape strings. Add the modules to the data-module lint
list. Keep syntax classification separate from interaction styles.

Keep the conversation calm by leaving long text in the reading foreground.
Apply a pastel accent to short words, the prompt lead, decision keys and
the single active selection. Keep the background under terminal control.
The middle column gives the default named ANSI colours. For the optional
light and dark truecolour profiles use the [pastel palette](palette.md)
for the same roles. A palette switch must preserve weight, spacing,
action order, selection, role words and the position of every cell.

| Meaning | Default terminal palette | Carries meaning without colour |
| --- | --- | --- |
| Title or strong | Bold default foreground | Same weight. Work page sections, including Attention, and popup titles use it. |
| Body, explanation, cost, target, action verb | Normal foreground | Plain, readable sentence, no fading under active text |
| Accent | Cyan on the spaced bold wordmark, prompt lead, current step or running indicator | Position, shape and current or running word. Keep the spaced bold wordmark. |
| Selection | Inverse and bold on the active row, with a leading marker | Keep the marker in a separate gutter and inverse independent of colour. The prompt cursor is a single cell. Retain the explicit Attention treatment only where tested. |
| Success or permission to proceed | Green on the outcome or allowed key only | `completed`, `Allow once` and the actual scope. Colour conveys no preferred answer. |
| Failure, denial or destructive choice | Red on the relevant word or key | Preserve distinct words and the affected item. An explicit denial never reads as failed execution. |
| Attention or uncertainty | Yellow on waiting, paused, unavailable setup, risk or uncertain outcome | A reason and an action. A missing key says how to connect. |
| Secondary decoration | One muted style, dim only on separators, gutters, filler and inactive backdrop | Normal if unsupported. Never use a gray foreground as the only distinction. |
| Code and reference | Short inline code may use cyan. Keep lexical colours local to syntax. | Literal characters, code boundaries and visible link destinations |

Retain the existing palette selection shape and distinguish it from the
prompt by the inverse **row** and alignment. Do not create another prompt
glyph. A full-screen monochrome popup uses a padded opaque rectangle with
continuous top and bottom rules, a strong title and a separate way back.
Use the same open sides inline so a screen reader has no border on each line.
Check the two edges against dense transcript text. The proposed side borders
would take content cells from the narrowest screens. A marketing badge
alone does not establish a brand palette. Keep the terminal accent and
label any future marketing captures with their actual terminal profile.

### Decision keys and hints

1. Preserve the key order and available actions from the owning reducer.
   Use `legend.ts` and `legend-row.ts` to fit **items** first and retain their
   span ranges per physical line. Do not parse a painted string back into
   commands. A user-supplied key lookalike is inert text.
2. Draw bracketed keys and universal keys with the same bold treatment.
   Colour by their actual effect, including red refusal, green permission,
   yellow interruption and plain navigation. Keep verbs readable and exits
   last. Locked choices state the wait in words. Preserve the words even in
   a terminal that ignores bold. Never style a whole row as muted.
3. Use the one painter in `question-card-view.tsx`, `checkpoint-card-view.tsx`,
   `instruction-consent-view.tsx`, `run-card-view.tsx` for gates and budgets,
   the exit guard in `home-view.tsx`, and `tool-review-view.tsx`. Apply it to
   Home, chat, palette and popup hints. Permit the established two-row
   decision legend, with the way out on the final row. Drop optional actions
   before shortening a required verb. Test that every shown key acts exactly
   as advertised and every enabled decision has a visible way to respond.
4. Never combine bold with an enclosing dim span. The SGR reset for intensity
   can clear both. Use `text.tsx` and `emphasis.ts` to suppress bold only on
   the inactive dimmed backdrop. Reopen and close a popup on a selected row,
   inside a quote and beside a tool group. Compare the restored text and
   each cell's weight, inverse and colour with the initial frame.

## 1c. One right edge and a bounded frame

Move the shared margin, prompt lead width and caps to one geometry module.
Have `home-layout.ts`, `home-notice.ts`, `chat-grid.ts`, `sheet-frame.ts`,
`run-screen-view.tsx` and [popup geometry](../../../../apps/cli/src/popups/geometry.ts)
consume it. Measure in display cells after the screen filter. Subtract
padding, gutter, text prefix and cursor exactly once. Keep the width of the
terminal distinct from the budget of its content.

| Terminal | Margin | Grid, prompt, rule, ordinary sheet or run | Prose maximum | Standard popup outside / inside | Full inspection outside |
| --- | ---: | ---: | ---: | ---: | ---: |
| 80×24 | 6 | 68 | 68 | 68 / 66 | 78 |
| 82×24 | 6 | 70 | 70 | 70 / 68 | 80 |
| 87×24 | 6 | 75 | 75 | 75 / 73 | 85 |
| 99×30 | 6 | 87 | 84 | 76 / 74 | 97 |
| 100×30 | 8 | 84 | 84 | 76 / 74 | 98 |
| 120×40 | 8 | 96 | 84 | 76 / 74 | 118 |
| 200×50 | 8 | 96 | 84 | 76 / 74 | 132 |

Keep the left edge fixed on each grid. Choose 84 for prose to preserve the
existing 100-column reading width while shortening the longest paragraphs.
Fences, tables and the editor may use all 96 cells. Fit status, hints, warnings
and the keyless prompt to the grid. [Unit 2](transcript.md) explains the
specific width finding and the stream budget.

- Use an ordinary sheet's inner width for the body, numbers, target and
  legend. Test the longest command, diff, web recipient and MCP tool. Overflow
  is a reason to expose inspection and keep Allow locked. Never shorten a
  required identity into apparent agreement. Keep the heavy decision rule,
  thin popup rule and open sides.
- In `tool-review-screen.ts` and `tool-review-view.tsx`, cap full inspection
  width at 132 including the frame. Preserve the read-only preference for a
  112-column input to geometry, expandable for complete tool identity up to
  the cap. Wrap or page remaining identity visibly. Keep the existing 78×23
  frame and [twelve-row base](../../../decisions/0254-keep-twelve-inspection-rows-at-the-terminal-floor.md)
  at 80×24, with target and message rows. Reasons, warnings and search
  take rows from that body. One geometry
  feeds paging, target visibility, copy, hit testing and acknowledgement.
  Changing it invalidates the old proof. Test one extra row and one extra
  cell, including a resize between the last page and the decision.
- Below 80×24 use one plain instruction, `Enlarge to 80x24`, with the actual
  exit or refusal action and `relavium --help` where feasible. Keep Home
  and decisions behind the floor. Narrow standalone chat can remain readable
  with an early size warning. If the inline role plus a space no longer fits
  the margin, reserve a host-only role line ahead of its content. Never
  concatenate a user value into a role. Suspend when even that line cannot
  fit. Test 60×20, 40×12, 28, 27, 22 and 16 columns, zero and invalid dimensions,
  then enlarge. Keep prior drafts, focus and scroll position without replay
  of static rows. A compact fully interactive Home stays outside this phase.

## 1d. Edit a value without losing the form

Use `native-prompt-channel.ts`, `native-prompt-host.tsx`,
`native-prompt-guards.ts` and `native-prompt-view.tsx`. The current channel
appends text, treats Delete as Backspace and considers Meta a cancellation.
Implement movement and windowing as pure operations shared with the composer.
Keep the actual secret inside its channel.

- Show an inverse caret even on an empty field. Move by grapheme with Left
  and Right, support Home and End, remove before the cursor with Backspace
  and after it with Delete. Insert a paste at the cursor as one edit.
  For long ordinary fields reveal the cursor with continuation markers and
  offer position feedback in inline mode. Do not emit changing position
  messages when the operator is idle.
- Passwords stay masked within the existing 32-marker display bound.
  Keep cursor feedback relative to that masked window. Never put the raw
  value, absolute length or clipboard data into a React snapshot, history,
  announcement, log, error, transcript or test capture. Preserve clearing on
  resize, cancel and teardown. Test editing both sides of the mask limit
  with a dummy value.
- A recognized Meta chord in a text field edits nothing and leaves it open.
  Preserve genuine Escape and Ctrl+C cancellation, including before the
  first visible frame. Classify the same event consistently at the input
  gate and in the channel. Admit printable composed text from the terminal
  through the existing validation. Exercise Option, AltGr, IME, dead keys,
  coalesced chunks and held openers on a real terminal.
- Reject the whole inadmissible paste. Do not trim a newline silently or send
  a prefix. Preserve the prior value and the invalid latch until an explicit
  correction or cancellation. An ordinary field can say
  `Error — unsupported space U+00A0. Remove it and paste again.`
  A secret field uses a fixed remedy such as
  `Error — paste one line without extra spaces or a line break.`
  Test CRLF, NBSP, ideographic space, controls, combining marks and existing
  field limits. A paste or caret movement cannot submit any answer.

## 1e. Evidence and handoff

- [ ] Extend `surface-matrix/product-surfaces.ts` completeness from the
  command registry's placements and an explicit list of non-command states.
  Include actual first-run self-open, live run, queue, attachment, Activity,
  dock, settings, models, web, MCP, context, notes, skills, undo and authoring
  paths. Every missing state fails or has an explicit owner and reason.
  Preserve existing negative controls and close stale exceptions.
- [ ] Keep the eight supported baseline combinations and the below-floor
  cell. Add targeted widths above for Home, chat, one popup and each
  decision family. Test both renderers below floor. In `properties.ts`
  and `terminal.ts` inspect actual key, outcome and selection cell styles.
  Include tinted Attention, the no-colour inverse row and restored backdrop.
  A test must fail if a decision key becomes dim, its verb disappears or
  failure takes the success role. Preserve a separate text golden.
- [ ] Add a source guard for new ad hoc colour mappings and handwritten
  legends. Retire existing exceptions per converted view. Unify the status
  words read by run history, run detail, final summary and the human CLI
  renderer. Unit 9 owns output compatibility and the money/absence audit.
  Keep a finite English copy table for repeated labels and plural forms.
  Replace width-sensitive `.length` and padding in tabs, mode, import,
  export and pricing cards. Exercise 256-character values, Turkish, CJK,
  combining characters, emoji and mixed-direction samples. Preserve
  control filtering. Translation and full right-to-left layout need later work.
- [ ] Today `preferences.theme` accepts a string without affecting the
  renderer. Document that limit until the [palette controls](palette.md)
  ship. Then update the [configuration reference](../../../reference/contracts/config-spec.md),
  Settings and examples together. Use the [planned fallback rules](palette.md#planned-resolution-and-fallback). Test legacy strings, both pastel profiles,
  unsupported colour depth and colour disabled. Report the effective fallback
  and preserve the saved choice. Keep broader theme customization in 2.6.L.
- [ ] Add the reason for `--no-alt-screen` to the README, CLI help, in-app
  help, setup completion and the local renderer facts in Doctor. Explain that
  inline preserves terminal scrollback while using a live prompt. Include a
  terminal setup example with monospace font, 15–16 px, line height 1.2–1.35,
  ligatures off, distinct bold and coverage of `› ▸ ⇄ ◐ ◉ ━`. These are
  emulator settings. Record actual profile, palette, size and scale for
  each light and dark capture, including large text and ignored dim.
  Target 7:1 for body text and at least 4.5:1 for readable secondary text.
  The design sample's dim value of 3.93:1 is from artwork. Real ANSI
  contrast remains unmeasured until the profiles are tested.
- [ ] Exercise input, sheet arrival, response, escape and copy with
  VoiceOver on macOS, NVDA on Windows and Orca on Linux. Check terminal
  emulators, editor terminal, tmux and SSH separately. Record what was
  announced, missed or repeated and the number of idle writes. Refresh
  rendered evidence alongside [MVP-11's known deviations](../mvp-11/closeout-evidence.md)
  without relabelling old concept frames as captures.
- [ ] Update the [surface language](../../../reference/cli/surface-language.md),
  [accessibility](../../../reference/cli/accessibility.md),
  [Home](../../../reference/cli/home.md) and [settings](../../../reference/cli/settings.md)
  descriptions in the same increments as the behaviour. Apply the
  [testing standard](../../../standards/testing.md) and the phase's separate
  review requirements to secret entry, terminal output and decision frames.
