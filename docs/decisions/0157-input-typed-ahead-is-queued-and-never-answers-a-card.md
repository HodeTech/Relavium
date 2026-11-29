# ADR-0157: Input typed ahead is queued, and it never answers a card

- **Status**: Proposed — 2026-11-29. Drafted in the MVP-5 design pass (decision D95, the maintainer's ruling R11 of the same day: a queue of at most eight messages and a dedicated "send now" key). The maintainer accepts. D64 tier: **rigor with a separate security sitting**, because the increment changes what the chat does with the keys that arrive while a turn runs, which is the input side of the approval guards. Nothing in this ADR has been built or run.
- **Date**: 2026-11-29
- **Decides**: the type-ahead queue (what it holds, its bounds, how it is shown, when it releases, how `Esc` pauses it, how it ends); the steer key and what steering does; the invariant that typed or pasted input is never an answer to any card; what counts as foreign-key evidence now that the composer accepts keys while a turn runs; the one change to the agent's question card that this needs.
- **Amends**: [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) note 9 (the premise "the composer drops it while a turn runs"; the guards and their values are not touched), [ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md) §1 (one row and one hint: `Ctrl+C` on an idle chat with a paused queue, and the count in the exit hint), [ADR-0132](0132-the-model-can-ask-the-user-a-structured-question.md) (the question card waits out the typing that came before it, §8). Dated `> Amended` notes are added to those ADRs when this one is accepted; their bodies are not edited now.
- **Related**: [ADR-0147](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) (a sheet replaces the prompt block), [ADR-0145](0145-the-cli-has-one-surface-language.md) (the legend grammar), [ADR-0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md) (what an interrupted turn leaves), [ADR-0095](0095-what-an-agent-session-remembers-across-turns.md) (turn identity), [ADR-0136](0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md), [ADR-0050](0050-cli-history-db-at-rest-posture.md), [ADR-0122](0122-the-home-is-the-interactive-product.md), [MVP-5 plan](../roadmap/phases/mvp-5.md), [unit 7 plan](../roadmap/phases/mvp-5/unit-7-input-and-entry.md), [MVP-11 §5.5](../roadmap/phases/mvp-11.md#55-security-invariants-the-floor-that-does-not-move) (the invariants this ADR must keep)

> **Draft.** The maintainer accepts; nothing downstream starts until Accepted.

## Context

**What the chat does with a key while a turn runs, read from the code on 2026-11-29.** `reduceChatKey` (`apps/cli/src/render/tui/chat-input.ts`) returns `none` for every key except `Shift+Tab`, `Ctrl+T` and `Esc` while `running`; the prompt row is not drawn (`showIdlePrompt` is `!running`); a bracketed paste is dropped (`pasteIsEditable` requires `!running`). Typing during a turn is lost. The person who knows the next instruction waits, or types it and finds nothing there.

**The same keys are evidence for the approval guards.** The chat store's `handleReviewInput` is the single choke point: the host routes every key to it before anything else, and with no card open it records the key as a *foreign key* (`keyHistory.lastForeignKeyAt`) and hands it back to the composer. `usePaste` calls `noteForeignInput()` before it asks whether the composer may take the paste. An affirmative chord (`Ctrl+Y`, the first `Ctrl+G` or `Ctrl+O`) is refused when a foreign key arrived in the previous 1.5 s (`APPROVAL_TYPEAHEAD_MS`), when the previous key of any kind is under 300 ms old, when the card has been on screen under 400 ms, or when a card was resolved by a key in the previous 2 s ([ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) notes 9 to 12, values in [chat-session.md](../reference/cli/chat-session.md#mvp-3-interaction-contract)). The comment on `APPROVAL_TYPEAHEAD_MS` states the premise: "the composer drops it while a turn runs, which is a person typing the next instruction". Type-ahead makes that premise false. If it were left unexamined, an implementer who moves the evidence next to the code that drops a key would silently stop recording the keys the composer now keeps.

**Why this is a security increment and not only a convenience.** The hazard that produced the chord rule is exactly this one: the person types the next instruction while the turn runs, a card opens during the pause, and a typed key lands on it ([ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) note 12, the maintainer's ruling of 2026-11-17). Making typing during a turn a feature raises the rate at which it happens from "rare" to "routine". The agent's question card has the same exposure with weaker protection: its digits choose an option and any printable key starts the person's own answer, behind a 250 ms settle only ([ADR-0132](0132-the-model-can-ask-the-user-a-structured-question.md)).

**What the design inherits.** A sheet replaces the prompt block and the keyboard belongs to it ([ADR-0147](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md) §1; [MVP-11 §5.5](../roadmap/phases/mvp-11.md#55-security-invariants-the-floor-that-does-not-move) rules 1 to 3 and 12). A turn is `user row → tool rows → terminal row`, and a user row inside a turn would break turn identity ([ADR-0095](0095-what-an-agent-session-remembers-across-turns.md) §1, 2026-09-18 note). An aborted turn stays as a content-free marker the model is told about ([ADR-0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md)). `Esc` stops the running turn and a stop is never delayed ([ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md)). The phase register planned a type-ahead queue with a steer-now affordance "considered" ([phase 2.6, 2.6.E](../roadmap/phases/phase-2.6-conversational-authoring.md)); the maintainer ruled on 2026-11-29 that both are in MVP-5.

## Decision

**While the chat is busy the composer accepts a plain message and queues it; the queue sends one message at a time when the chat is idle and nothing is open; `Esc` stops the turn and pauses the queue; one key sends the draft now by stopping the turn first. A key or a paste that reaches a card is never an answer, is never kept for later, and is recorded as typing exactly as before.**

```mermaid
flowchart TD
    K["a key or a paste reaches the chat"] --> S["store.handleReviewInput<br/>records the key: previous key, foreign-key evidence"]
    S --> Q{"a card or a sheet<br/>owns the keyboard?"}
    Q -- yes --> C["the card reduces it: a chord answers,<br/>anything else is swallowed.<br/>Composer, draft and queue are untouched"]
    Q -- no --> B{"is the chat busy?"}
    B -- no --> I["idle composer: edit, Enter sends"]
    B -- yes --> T["type-ahead composer: edit,<br/>Enter queues a plain message,<br/>the steer chord sends the draft now"]
```

### 1. The invariant

1. **Typed or pasted input never answers a card.** That covers the approval and command cards, the continue checkpoint, the agent's question (§8 gives it its extra wait), the MCP consent card, the Home's run, budget and exit cards, and every popup's chord step. The answers stay the Ctrl chords of [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) note 12 and [ADR-0118](0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), and nothing in this ADR adds one.
2. **A queued message is never delivered to a card**, to an `ask_user` question, to a checkpoint or to a consent. It goes to the model as an ordinary user turn, or nowhere.
3. **Every guard keeps its value and its origin**: the 400 ms dwell from the first acknowledged frame, the 300 ms quiet gap since any key, the 1.5 s typing window since the last foreign key, the 2 s lockout since the last key-resolved card, the 0.8 to 5 s Enter confirmation, the question card's 250 ms settle. This ADR loosens none. A loosening needs a measurement and a separate security sitting; a tightening does not.
4. **The new keys answer nothing.** The steer chord and the queue chords are not in `isAffirmativeReviewKey`, are ignored by every card reducer, and are foreign keys at a card. `Alt+Enter` is never the Enter that confirms a `Ctrl+G` or `Ctrl+O` step (`isAlwaysConfirmKey` already requires `!key.meta`; the popup reducers' `plainEnter` the same). A terminal that sends `Esc` then `Enter` inside its escape window delivers `Alt+Enter`: at a card that is a no-op, not an answer, and the person presses `Esc` again.

### 2. What counts as foreign-key evidence (decided)

**Every key and every paste that reaches the chat is evidence of typing, whatever the composer then does with it.** Evidence describes what the person was doing, not what the program did with the key.

- The recording stays where it is, in `handleReviewInput` for keys and `noteForeignInput` for pastes, and it happens **before** the composer, the queue or a card sees the input. A composer that accepts a key does not remove it from the evidence. The comment on `APPROVAL_TYPEAHEAD_MS` and the one in `handleReviewInput` are rewritten to say "a key the composer takes or drops".
- The sources, named so that none is forgotten: a printable key kept in a draft, `Enter` that queues, deletions and motions, history recall, the `@` picker's keys, a paste, the steer chord, the queue chords, and every key a sheet swallows. A swallowed key also restarts the 1.5 s window for the next card.
- **A release is not a key.** Sending a queued message is a host action: it is no evidence, no answer and no reset of any guard. A turn started by a release meets its cards with the full guards, counted from the person's last real key.
- Considered: **treat deliberate type-ahead as not foreign** (rejected: the guard's premise is that a person who was typing text has not, a moment later, decided to press Allow, and a queued message is exactly typed text); **a longer window while the queue is not empty** (not now: without a measurement it is a guess; the 1.5 s value came from simulated typing at 300, 200 and 130 ms per key, and typing speed does not change with this ADR, only what happens to the key; if the real-terminal study shows cards refused too often, a longer window is a measured follow-up).

### 3. A sheet owns the keyboard, and the composer is not a hiding place

While any sheet is open the composer receives **no key and no paste**. The draft and the queue keep their contents byte for byte and come back when the sheet closes. Keys typed at the sheet are dropped, not buffered. Considered: **buffer them into the hidden draft** (rejected: the person types "yes" meaning to answer the card, and a draft the screen does not show would queue it as a message to the model; dropping is safe and visible).

The queue strip belongs to the prompt block, which a sheet replaces, so it is not drawn under a sheet. No queue change can alter a sheet's frame or restart its dwell, and nothing a sheet draws depends on the queue.

### 4. What queues

The chat is **busy** when `chatIsBusy` says so: a turn runs, a `!` command runs, or a submit (a compaction, a command that has not returned) is in flight, with no card holding the screen. While busy the composer is live: characters, the editor motions, history recall, the `@` picker and paste. The `/` palette, `Ctrl+R` search and `Shift+Tab` stay inert, as today.

- `Enter` on a **plain message** (not a `/` command, not a `!` line) queues it: the composer clears and the strip shows it. A `/` or `!` line is **refused with one line** (`Commands and ! lines run when the chat is idle`) and stays in the composer. A command or a shell line that waited in a queue would run unattended later, under an authority the person gave at a different moment.
- **At most 8 messages.** The ninth `Enter` is refused with `Queue is full (8) · send or edit one first` and the draft stays. Bound per message and per queue: the same limit a sent message has; if none exists, 64 KiB and 256 KiB *(proposed, OD-Q3)*.
- **What the queue holds**: the text as typed and the `@path` markers as paths. File contents are read at release, through the same read floors as a typed submit, so the model gets the file as it is then (a turn may have edited it). A release whose `@` file cannot be read puts the message back at the head, pauses the queue and says why; nothing is sent. An `@` pick keeps its 2 s held-`Enter` guard.
- **Never persisted, never sent early.** The queue lives in the chat host's memory: no `history.db` row, no session record, no event, no input-history entry (the text joins the recall history when it is released, not when it is queued), no export, no `/copy`. Nothing reaches the model before its release.
- **Shown, bounded, scrubbed.** The strip is the line `Queued 3 · next when this turn ends` and at most three rows: all of them when there are three or fewer, else the first, `… N more`, and the last. Each row is the message's first line cut to the width. Text is drawn through the composer's own display path (control characters and bidirectional marks handled, host glyphs blanked), so a paste cannot forge host chrome. At most four rows at 80×24, in both renderers, no timer, no repaint but on an event.

```
   Queued 3 · next when this turn ends
   1  also add a test for the empty cart
   2  then update the README
   3  run the tests again
 › and make the error message friendlier
 ────────────────────────────────────────────────────────────────────────
 provider · model · ask · 42 turns · $0.1235 · ctx 18%
 Enter queue · [Alt+Enter] send now · Esc stops the turn
```

*(Drawing, not a screenshot. The keys are the proposals of §10; the legend is built by `legend()`, which drops optional items first.)*

### 5. When the queue releases

The queue is one pure module (its reducer and `nextQueued`), used by the standalone chat and by the Home's chat the way `reduceChatKey` and `pasteIsEditable` are, so the two surfaces cannot diverge. One pure function, `nextQueued(queue, hostState)`, decides when it releases, and a table test covers every row. It runs at every change of the facts it reads, so a release that was deferred happens when its reason ends.

| Fact | Releases the first message? |
|---|---|
| The last turn completed cleanly | yes, if the rest of the table allows |
| The turn ended by `Esc`, `Ctrl+C` or a checkpoint "stop" | no: the queue is **paused** |
| The turn ended `failed`, `denied`, `turn_limit`, `budget_exceeded`, or any other non-clean outcome | no: paused |
| The turn ended by a steer's own stop (§7) | yes: the steered message, whatever the outcome |
| A turn, a `!` command, a compaction or another submit is in flight | no: wait |
| A sheet, a popup, a native prompt, the palette, search or the `@` picker is open | no: wait |
| The queue is paused | no, with one exception: the steered message (§7) is the person's explicit send and releases whatever the pause state; the messages behind it stay |
| A steer was used while the queue was paused (an earlier `Esc` paused it) | the steered message releases when its turn settles; **the queue stays paused after it** and sends its first message only on the person's `Enter` on the empty prompt (§6) |

The reason for "clean only": the messages were written for a conversation as the person expected it to go. After a stop or a failure that expectation may be false, and a message sent into it unseen is the one place the queue could do harm. The queue releases **one** message per idle moment; the next one waits for the next clean ending. The 8-message cap bounds how long the queue can chain turns unattended, and the person wrote every one of them.

### 6. `Esc`, pause, resume and discard

- **`Esc` while a turn runs stops it, as it always did, and pauses the queue.** The pause is set **before** the abort is signalled, in the same synchronous step, for the reason [ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md) §2 orders reject before abort: the turn's settle can run in the same stack, and a release must not win that race. `Esc` is never "clear the draft": a stop is never delayed, and a draft survives it (`Ctrl+U` or Backspace edit it).
- **A paused queue** shows `Queued 2 · paused · Enter sends the first · [Ctrl+C] discards`. On an idle chat with an empty draft, `Enter` sends the first message and un-pauses; the rest follow after each clean ending. Nothing else un-pauses it: not a steer (§7), not a clean ending, not a model reseat. Typing a new message and pressing `Enter` sends it at once and leaves the queue paused.
- **`Ctrl+C` clears what was typed, one layer a press.** On an idle chat: the draft (as today), then a paused queue, then it arms the exit, as the idle row of [ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md) §1 says. While a turn runs it interrupts and pauses, and the exit hint names the cost: `Interrupting · press Ctrl+C again to end the session (3 queued messages are discarded)` *(proposed, OD-Q4)*.

### 7. Steer: send the draft now

**Steering stops the running turn and sends the draft as the next turn, ahead of the queue.** It is `Esc` and `Enter` as one key, for the person who sees the model going the wrong way and has the correction typed.

1. **When it is live**: a turn is running, the draft is not empty after trimming and is a plain message, and no sheet, popup or overlay is open. At an idle chat it does nothing and is not offered (there is no second spelling of `Enter`, so a `/` or `!` line has one path). At a sheet it is a foreign key and nothing else; it never rejects a card (only `Esc` and `Ctrl+C` do that, [ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md) §2).
2. **Effect, in one synchronous step**: the draft is set ahead of the queue as the **steered message** (it carries a steer mark and **the queue's pause state is not touched**); then the abort is signalled, the same one `Esc` performs. The turn is kept as the content-free interrupted marker ([ADR-0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md)), so the model sees that it was interrupted and then reads the correction. The steered message releases after the turn settles, whatever the outcome (§5). **A steer never releases, reorders, clears or un-pauses the queue:** a queue that `Esc` paused earlier stays paused after the steer and resumes only by the person's `Enter` on the empty prompt (§6); a queue that was not paused follows after clean endings exactly as it would without the steer.
3. **It acts on the draft only, never on the queue** (see 2). A held key therefore cannot chain: after the first press the draft is empty and the second press does nothing. To send a message that is already queued, stop the turn with `Esc` and press `Enter` on the empty prompt (§6).
4. **Why a stop and not an injection at the next round.** Injecting the message into the running turn would put a user row inside a turn, which breaks the turn identity that persistence, resume and the export rely on ([ADR-0095](0095-what-an-agent-session-remembers-across-turns.md) §1) and needs an engine change in the tool loop. Rejected for MVP-5; it stays an option behind its own ADR (OD-Q5). **Why not "front of the queue" without a stop**: that is what `Enter` already does for an empty queue; steering exists for the case where waiting is the cost.

### 8. The agent's question card waits out the typing that came before it

The question card has no lockout layer: its digits choose an option and any printable key starts the person's own answer once its frame has been visible for 250 ms. With type-ahead the common case is that the person is mid-sentence when the card opens, and the rest of the sentence would become the answer.

**Rule** *(recommended; confirm as OD-Q2)*: when the card opens it records the time of the last foreign key before it. Until 1.5 s have passed since that time, every key but the stop keys (`Esc`, `Ctrl+C`) is swallowed with the card's hint `Typed keys are ignored for a moment`, and each swallowed key restarts the wait. After the wait the card behaves as today, and its own keys do not restart it. A person who was not typing waits for nothing. The card is "not an approval" ([ADR-0132](0132-the-model-can-ask-the-user-a-structured-question.md)), so this is the smallest rule that keeps its answer the person's: the cost is a short pause only when typing came first.

### 9. Lifecycle

| Event | Queue |
|---|---|
| `/clear`, `/resume`, a new session | discarded; `/clear` says `Cleared · 3 queued messages discarded` |
| `/models` reseat (the conversation continues) | kept, paused; the messages will go to the new model |
| Leaving the chat (`Ctrl+C` twice, `/exit`), a crash, a closed terminal | gone: never persisted |
| `relavium chat -p` (one-shot), the plain and `--json` drivers | no queue: there is no composer; the drivers read lines one at a time and are byte-stable |
| The Home itself | no queue: nothing runs behind its prompt; only a chat has a turn to queue behind |

### 10. Keys *(proposed; the key-capture spike fixes them: OD-C and OD-Q1)*

| Operation | Key | Live when |
|---|---|---|
| Queue the draft | `Enter` | the chat is busy and the draft is a plain message |
| Send the draft now (steer) | `Alt+Enter` | a turn runs, the draft is not empty, no sheet |
| Take the last queued message back into the composer | `Alt+↑` | the queue is not empty and the draft is empty |
| Send the first queued message | `Esc`, then `Enter` | `Esc` stops the running turn and pauses the queue; at the idle, empty prompt `Enter` sends the first queued message and un-pauses |
| Clear one layer a press, then leave | `Ctrl+C` | idle: the draft, then a paused queue (discarded), then it arms the exit; a turn runs: it interrupts and pauses (*proposed, OD-Q4*) |
| Stop and pause | `Esc` | a turn runs |

*This is the one table of the queue's keys: [unit 7](../roadmap/phases/mvp-5/unit-7-input-and-entry.md), [chat-session.md](../reference/cli/chat-session.md) and [surface-language.md](../reference/cli/surface-language.md) carry it word for word.*

The Ink key parser the CLI uses reads `ESC` then `CR` as Return with the meta flag; whether each terminal sends it, and whether a terminal binds `Alt+Enter` itself (some bind it to full screen), is what the spike measures on the real terminals, in tmux and over SSH, not assumed. If `Alt+Enter` is unavailable the unit picks another bracketed chord that is not an answer chord (`Ctrl+Y`, `Ctrl+G`, `Ctrl+O`, `Ctrl+N`, `Ctrl+R`), not a key the editor or the question card owns (`Ctrl+A`, `Ctrl+E`, `Ctrl+J`, `Ctrl+K`, `Ctrl+U`, `Ctrl+W`, `Ctrl+T`, `Ctrl+S`) and not `Esc` or `Ctrl+C`; `Alt+S` is a candidate. **A terminal without a steer key loses a convenience, not a capability**: `Esc`, then `Enter`, does the same in two keys (on a non-empty prompt `Enter` sends the draft at once, on the empty prompt the first queued message). Steer is on the plan's cut line. Every new key is a `CHAT_KEYS` entry that a test presses on a mounted chat in the state where it is live, so `/help` cannot name a key that does nothing.

### Alternatives considered

- **Drop type-ahead and keep the refusal** (rejected: the maintainer's ruling R11; the cost of waiting is real).
- **Send queued text into the running turn** (rejected, §7).
- **Release after any ending, not only a clean one** (rejected, §5: it is the one way a typed-ahead message could meet a conversation that went differently from what the person assumed).
- **Allow `/` and `!` lines in the queue** (rejected, §4: they run later, unattended).
- **A queue-focus mode with arrow navigation and delete** (not now: it needs a modal state, and `Esc` inside it would either delay a stop or step out first; editing the last message back into the composer (§10) covers the need with no mode, and an earlier message is reached by taking the later ones back).
- **A persisted queue** (rejected: typed text would reach disk through a new path, the [ADR-0050](0050-cli-history-db-at-rest-posture.md) posture would have to be restated, and a stale queue could be released into a different conversation).

### Open decisions

- **OD-C** (contract): `Alt+Enter` availability, from the spike. **OD-Q1**: the key for taking a queued message back. **OD-Q2**: §8's wait for the question card (recommended yes). **OD-Q3**: the byte bounds of §4. **OD-Q4**: the `Ctrl+C` layer of §6, which amends the idle row of the interrupt keymap. **OD-Q5**: injecting a steer message at a tool-round boundary, which needs an amendment of ADR-0095 and is not planned.

### Evidence boundary

Nothing here was run. The 1.5 s, 300 ms, 400 ms and 2 s values are [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md)'s, measured there with the composer dropping keys; the unit re-runs those typing simulations with the composer accepting them.

## Consequences

### Positive

- A person who knows the next instruction types it while the turn runs, and nothing is lost.
- The approval path is no weaker: the evidence is recorded before the composer decides, a sheet takes the keys, and the new chords answer nothing.
- Steering is one key, and the engine's turn identity and the persister are untouched.
- A stop is never delayed and never loses the draft.

### Negative

- **Keys typed while a sheet is open are dropped.** A person who keeps typing a sentence through an approval loses the part typed after the card opened. Mitigation: the card says why once; the draft typed before it stays; the alternative (hidden buffering) is worse.
- **`Esc`, then `Enter` quickly, becomes `Alt+Enter`**, a no-op at a card. Mitigation: the card stays pending, which is the safe side; press `Esc` again.
- **A paused queue needs one deliberate `Enter`.** Mitigation: the strip says so; a stop is when a queued message is most likely wrong.
- **The question card can swallow keys for up to 1.5 s** when typing came first. Mitigation: the hint says why; a non-typing person waits for nothing.
- **A second path from typed text to the model now exists** (the release). It carries the person's own text and the person's own mode; it adds no authority. The 8 cap and the clean-ending rule bound it.
- **The prompt block is live during a turn**, so the running hint, the busy line, `chatIsBusy`, `pasteIsEditable`, `CHAT_KEYS`, the legend golden and the surface matrix all change. Mitigation: the surface-matrix test (alternate screen and inline, colour and none, 80×24 and 100×30) and the floor pins are re-run, not rewritten.

### Neutral

- Landing obligations, in the unit's commits: a `> Amended` note on ADR-0129 note 9, ADR-0115 §1 and ADR-0132; the paste-gate sentence in [chat-session.md](../reference/cli/chat-session.md) and the "type-ahead deferred" sentence in [home.md](../reference/cli/home.md); the `/help` keys.
- **What the three dated notes say, written when this ADR is accepted** (the old bodies are not edited). ADR-0129 note 9: *the premise that the composer drops a key while a turn runs no longer holds (ADR-0157): the composer keeps a plain message typed during a turn in a queue; every key and every paste that reaches the chat is still foreign-key evidence, recorded before the composer, the queue or a card sees it, whatever the composer then does with it; no guard changes its value or its origin.* ADR-0115 §1: *one row: `Ctrl+C` on an idle chat clears the draft, then a paused queue, then arms the exit; while a turn runs it interrupts and pauses the queue, and the exit hint names how many queued messages would be discarded.* ADR-0132: *the question card waits out the typing that came before it: 1.5 s after the last foreign key, every key but `Esc` and `Ctrl+C` is swallowed with `Typed keys are ignored for a moment`.*
- **Order.** The unit builds after unit 3 (the headless exact-hash rule that `-p` runs on, [ADR-0151](0151-repository-instruction-files-are-consented-by-content-and-labelled-as-data.md)) and before unit 9; it needs no other unit's code. Its tier is rigor with a separate security sitting, like every unit of the milestone.
- Pins (each shown to fail under its mutation): evidence recorded for every accepted key kind and a paste, with the mutation that moves the recording into the drop branch; the composer and queue byte-for-byte unchanged across a sheet; the steer chord at an armed `Ctrl+G`, `Ctrl+O`, the checkpoint and a popup chord step answers nothing; abort ordered after the pause and after the steer mark; a steer while the queue is paused releases only the steered message and leaves the queue paused (the mutation that lets a steer un-pause or release the queue must fail it); the release table in full; `/` and `!` refused; no queue text in any table, event, input-history file or export (a sentinel string); `@` read at release; a held `Enter` and a held steer queue and steer once; the question card's wait; the strip's four-row bound in both renderers with no timer; plain, `--json` and `-p` output byte-stable.
