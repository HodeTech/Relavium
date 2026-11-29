# MVP-5 unit 7 — Input and entry: the type-ahead queue, chat --model/--provider and one-shot -p

> Status: **Proposed design, unshipped — 2026-11-29 (scope ruled by the maintainer; the ADRs are Proposed).** Nothing in this file is built, run or measured. Every number is a design bound or a target for the unit's harness. The queue is decided by ADR-0157 (input typed ahead is queued and never answers a card), written as **Proposed**: the maintainer accepts it, and this unit does not start until it is Accepted. `--model/--provider` and `-p` follow [ADR-0110](../../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md) (explicit CLI compatibility) and need no ADR of their own.
>
> Last updated: 2026-11-29

- **Tier**: rigor (D64): one new complete cumulative review round with no blocker, high or medium finding **and a separate security sitting**. The queue changes what the chat does with the keys that arrive while a turn runs, which is the **input side of the approval guards**, and `-p` is an unattended path that must fail closed. [Section 4](#4-security) says what the sitting covers and why it is warranted.
- **Order and size**: M. Unit 7 of 9, **built eighth** (U1, U2, U3, U4, U5, U6, U8, **U7**, then U9, the reviewer); **it depends on unit 3**, whose headless exact-hash rule `-p` runs on, and on no other unit's code ([mvp-5.md](../mvp-5.md)). One increment, one review cycle. **Cut-line candidate:** the steer key (everything else is not optional).
- **Decisions it builds**: D95 (a queue of at most eight and a dedicated send-now key), D71 as widened by D85 (`--model/--provider` and one-shot), D87 (the headless instruction rule it runs on). **ADR:** [ADR-0157](../../../decisions/0157-input-typed-ahead-is-queued-and-never-answers-a-card.md). It amends the notes of [ADR-0129](../../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md), [ADR-0115](../../../decisions/0115-one-interrupt-keymap-for-the-interactive-cli.md) and [ADR-0132](../../../decisions/0132-the-model-can-ask-the-user-a-structured-question.md) by dated notes written when ADR-0157 is accepted.
- **Siblings**: [unit 3](unit-3-instruction-files.md) (the headless rule and the two instruction flags `-p` runs on), [unit 2](unit-2-auto-flow.md) (the guards are unchanged; the question card), [unit 6](unit-6-undo.md) (no writes happen in `-p`), [unit 8](unit-8-os-confinement.md).
- **Existing decisions it relies on**: [ADR-0057](../../../decisions/0057-cli-chat-modes-and-per-tool-approval.md) (modes, fail-closed), [ADR-0059](../../../decisions/0059-cli-mid-session-model-reseat.md) (the reseat and its disclosure), [ADR-0117](../../../decisions/0117-a-denied-tool-call-returns-to-the-model.md), [ADR-0119](../../../decisions/0119-an-interrupted-turn-stays-as-a-content-free-marker.md), [ADR-0118](../../../decisions/0118-a-command-outside-the-allowlist-asks-instead-of-failing.md), [ADR-0147](../../../decisions/0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0145](../../../decisions/0145-the-cli-has-one-surface-language.md), [ADR-0050](../../../decisions/0050-cli-history-db-at-rest-posture.md), [ADR-0049](../../../decisions/0049-cli-machine-output-contract.md).
- **Canonical homes this plan links and does not restate**: the guard values and the card ([chat-session.md](../../../reference/cli/chat-session.md#mvp-3-interaction-contract)), the interrupt keymap ([chat-session.md](../../../reference/cli/chat-session.md#the-interrupt-keymap--mvp-4-adr-0115)), the shell grammar, output modes and exit codes ([commands.md](../../../reference/cli/commands.md#output-modes), [exit codes](../../../reference/cli/commands.md#exit-codes)), the one-shot precedent ([`relavium agent run`](../../../reference/cli/commands.md#relavium-agent-run)), the surface language ([surface-language.md](../../../reference/cli/surface-language.md)). The flags, the diagnostics and the exit codes are [commands.md](../../../reference/cli/commands.md)'s *MVP-5* section, and the queue's behaviour is [chat-session.md](../../../reference/cli/chat-session.md)'s; this plan quotes their sentences and adds the build's algorithms, tests and risks. Where this plan and ADR-0157 differ, the ADR governs; the queue's keys are the one table of 2.1, which ADR-0157 §10, chat-session.md and surface-language.md carry word for word.

## 1. Goal and non-goals

**Goal.** Three ways in, each small, each safe. A person types the next instruction while a turn runs and nothing is lost, without that typing ever answering a card. A person starts a chat on a chosen model without opening a picker. A script runs one turn and reads one answer, with the run kept like any chat.

| # | Goal | Measured by |
|---|---|---|
| G1 | While the chat is busy the composer accepts a plain message and queues it (at most 8); the queue sends one message per idle moment, after a clean ending only | The release table test, every row; the lifecycle tests |
| G2 | **Typed or pasted input never answers a card.** Every guard keeps its value and its origin; the evidence is recorded before the composer decides | The typed-ahead corpus; the evidence tests with their mutations |
| G3 | `Esc` stops the turn and pauses the queue; one key sends the draft now by stopping the turn first (cut-line candidate) | The abort-order test; the key-capture spike's table |
| G4 | `relavium chat --model <id> --provider <id>` starts a fresh chat on that model, validated against the catalog, with ADR-0110's compatibility rules | The flag matrix; no side effect before validation |
| G5 | `relavium chat -p <prompt or ->` runs one turn, prints the final reply, fails closed on every approval, and persists like a chat | The print tests; the exit-code table |
| G6 | The idle, busy and help copy says what the new keys do, in the surface language | The legend golden and `CHAT_KEYS` pins |

**Non-goals.**

- **Injecting a message into the running turn** (it would put a user row inside a turn and break turn identity; ADR-0157 OD-Q5, a later ADR).
- **A persisted queue, a queue of `/` or `!` lines, a queue-focus mode with arrow navigation** (ADR-0157 alternatives).
- **A longer typing window while the queue is non-empty** (a measured follow-up, not a guess).
- **Interactive approvals in `-p`, a `--mode` option for print, a way to skip persistence, `-p` with `--continue`, a root-level `relavium -p` shorthand, an implicit read of piped stdin when a prompt is given.** Each is an open decision of [section 9](#9-risks-and-open-decisions) with a recommendation.
- **New config keys, new events, new database tables.** The queue is memory only; `-p` emits the existing session events.
- **Changing the Home.** The Home has no queue (nothing runs behind its prompt) and takes **none** of the flags of this unit (`--model`, `--provider`, `-p`) **nor of unit 3's two instruction flags**: bare `relavium` refuses them as unknown options ([commands.md](../../../reference/cli/commands.md#the-instruction-flags)).

```mermaid
stateDiagram-v2
  [*] --> Empty
  Empty --> Waiting: Enter on a plain message while busy
  Waiting --> Waiting: Enter while busy (up to 8)
  Waiting --> Paused: Esc or first Ctrl+C, or a stop, a failure or a checkpoint stop
  Paused --> Paused: steer (releases only the steered message)
  Waiting --> Waiting: release after a clean ending (one message)
  Paused --> Waiting: Enter on an empty idle prompt (sends the first)
  Paused --> Empty: Ctrl+C at an idle empty prompt (discards)
  Waiting --> Empty: the last message is released or taken back
  Waiting --> Empty: /clear
  Waiting --> Paused: model reseat (kept, paused)
```

## 2. What the user sees

All frames are **drawings, not screenshots**, on the chat grid at 80×24 (margin 6, content column 68; nothing here is wider than 76). Wording, glyphs and the legend grammar are the surface language's ([surface-language.md](../../../reference/cli/surface-language.md)); the legend rows are built by `legend()`, which drops optional items first, so a row at 80 columns can omit what the same row shows at 100.

### 2.1 Typing ahead

While a turn runs the prompt stays live. `Enter` on a plain message queues it. The strip sits directly above the prompt: the title line, then at most three rows (all of them when there are three or fewer, otherwise the first, `… N more`, and the last), each the first line of the message cut to the width. The whole prompt block takes at most four extra rows; both renderers; nothing repaints on a timer.

```text
      Working… 14s · type to queue · Esc stops the turn
      Queued 3 · next when this turn ends
      1  also add a test for the empty cart
      2  then update the README
      3  run the tests again
      › and make the error message friendlier█
      ────────────────────────────────────────────────────────────────────
      anthropic · claude-haiku-5-5 · ask mode · 3 turns · ctx 18%
      Enter queue · [Alt+Enter] send now · Esc stops the turn
```

With more than three queued the strip keeps the first and the last:

```text
      Queued 8 · next when this turn ends
      1  also add a test for the empty cart
      … 6 more
      8  run the tests again
      › █
      ────────────────────────────────────────────────────────────────────
      Queue is full (8) · send or edit one first
```

The last line is the 3-second notification a ninth `Enter` raises; the draft stays. A `/` or `!` line is refused, and stays in the prompt:

```text
      › /clear█
      ────────────────────────────────────────────────────────────────────
      Commands and ! lines run when the chat is idle
```

`↑` still recalls what you sent before. `Alt+↑` takes the **newest queued message back into the prompt** (it leaves the queue; an earlier one is reached by taking the later ones back). At 100 columns the legend also shows `[Alt+↑] take back`; at 80 it is the first optional item to go. The keys shown are the proposals of [section 3.5](#35-the-steer-key-and-the-key-capture-spike): the spike fixes them.

**The keys of the queue, as one table** (the same table, word for word, as in ADR-0157 §10, [chat-session.md](../../../reference/cli/chat-session.md) and [surface-language.md](../../../reference/cli/surface-language.md)):

| Operation | Key | Live when |
|---|---|---|
| Queue the draft | `Enter` | the chat is busy and the draft is a plain message |
| Send the draft now (steer) | `Alt+Enter` | a turn runs, the draft is not empty, no sheet |
| Take the last queued message back into the composer | `Alt+↑` | the queue is not empty and the draft is empty |
| Send the first queued message | `Esc`, then `Enter` | `Esc` stops the running turn and pauses the queue; at the idle, empty prompt `Enter` sends the first queued message and un-pauses |
| Clear one layer a press, then leave | `Ctrl+C` | idle: the draft, then a paused queue (discarded), then it arms the exit; a turn runs: it interrupts and pauses (*proposed, OD-Q4*) |
| Stop and pause | `Esc` | a turn runs |

### 2.2 `Esc` pauses; a paused queue

`Esc` while a turn runs stops it (as always) and **pauses** the queue before the stop is signalled. A stop or a failure also pauses it. The strip says so, and one deliberate `Enter` sends the first message and un-pauses:

```text
      Queued 2 · paused · Enter sends the first · [Ctrl+C] discards
      1  also add a test for the empty cart
      2  then update the README
      › █
      ────────────────────────────────────────────────────────────────────
      anthropic · claude-haiku-5-5 · ask mode · 3 turns · ctx 18%
      / for commands · Shift+Tab mode
```

Typing a new message and pressing `Enter` sends **that** message at once and leaves the queue paused. `Ctrl+C` clears what was typed **one layer a press**: the draft, then a paused queue, then it arms the exit. While a turn runs the first `Ctrl+C` interrupts, pauses, and the exit hint names the cost: `Interrupting · press Ctrl+C again to end the session (3 queued messages are discarded)` (the count is dropped when the queue is empty).

### 2.3 What a card does with typed text

A sheet owns the keyboard. **The composer receives no key and no paste while it is open**; the draft and the queue keep their contents byte for byte and come back when the sheet closes; keys typed at the sheet are dropped, not buffered. The strip belongs to the prompt block, which a sheet replaces, so it is not drawn and nothing a sheet draws depends on the queue. The card is exactly today's card:

```text
━━ Approval needed · ask mode ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━ waiting 0:09 ━━
 Edit src/billing/invoice.py                               +3 -1 · 214 bytes
   3 + TAX_RATE = 0.20
   6 -     return sum(i.price * i.qty for i in items)
   6 +     net = sum(i.price * i.qty for i in items)
   7 +     return round(net * (1 + TAX_RATE), 2)
 Asked because: ask mode asks before every action

 [Ctrl+Y] Allow · [Ctrl+G] Allow all file edits this session
 [Ctrl+N] Deny · [Ctrl+R] Deny + reason · [v] full diff · Esc stops the turn
```

When the card closes the prompt block returns with the draft (`and make the error message friendlier`) and the three queued messages as they were. Nothing typed before, at or after the card was drawn answered it: a chord answers only through the guards ([section 3.3](#33-the-evidence-rules-and-the-guard-table)). The agent's question card additionally ignores keys for a moment when typing came first: its hint is `Typed keys are ignored for a moment` (3.4).

### 2.4 Steer: send the draft now

While a turn runs and the draft is a plain message, the steer key **stops the turn and sends the draft as the next turn, ahead of the queue**. The turn is kept as the content-free interrupted marker, so the model sees that it was interrupted and then reads the correction. **The steer never releases, reorders, clears or un-pauses the queue**: a queue that `Esc` paused earlier stays paused after the steer and resumes only by the person's `Enter` on the empty prompt; a queue that was not paused follows after clean endings as it would without the steer. It acts on the **draft only**: after the first press the draft is empty and a second press (a held key) does nothing. To send a message that is already queued: `Esc`, then `Enter` on the empty prompt (two keys, the path every terminal has). At an idle prompt the key does nothing and is not offered. At a card it is a typed key and nothing else: it never rejects the card (only `Esc` and `Ctrl+C` do).

### 2.5 `chat --model` and `--provider`

The grammar, the conflicts and the diagnostics belong to [commands.md](../../../reference/cli/commands.md) (the *MVP-5* section on `relavium chat`); this plan quotes them so the drawings are complete and adds the build's rules in 3.6. A flag starts a **fresh** chat on that model for this invocation only; nothing is written to any configuration.

```text
$ relavium chat --model gpt-5.4-mini
(a fresh chat opens; the status line reads: openai · gpt-5.4-mini · ask mode)

$ relavium chat --provider openai
(a fresh chat opens on OpenAI's starter model, gpt-5.4-mini)
```

Refusals are exit `2`, before any session row, MCP connect or egress. Each is a **fixed sentence that never repeats what was typed** (ADR-0110: no arbitrary token reaches a diagnostic); the shell prints it after `relavium: `:

```text
$ relavium chat --model gpt-5.4-mini --agent reviewer
relavium: chat: --model and --provider cannot be combined with --agent, --continue or resume.
$ relavium chat --model acme-1
relavium: chat: no model matches --model and --provider. List models with relavium models.
$ relavium chat --model gpt-5.4-mini            (listed by two providers that both have a key)
relavium: chat: that model is offered by more than one provider. Add --provider.
$ relavium chat --provider acme
relavium: chat: unknown provider. List providers with relavium provider list.
$ relavium chat --provider openai               (no OpenAI key stored)
relavium: no API key for provider 'openai' — connect a key or review its source from the Home (start Relavium without arguments).
```

On a script surface (`-p`, plain) the last line is the shell's remedy: ``no API key for provider 'openai' — store one with `relavium provider set-key openai` or set RELAVIUM_OPENAI_API_KEY.`` To change the model of a saved conversation, resume it and use `/models`, which says before it moves that the conversation goes to the other provider.

### 2.6 `chat -p`: one turn, one answer

The grammar and the exit codes belong to [commands.md](../../../reference/cli/commands.md) (the *MVP-5* section on one-shot `-p`); the drawings below show what the person sees. The reply is printed **once, when the turn ends**, and is the only thing on stdout; the one footer line goes to stderr.

```text
$ relavium chat -p "list the exported functions in src/billing/invoice.py"
total(items)
apply_discount(items, code)
cost $0.0031 · 1,204 in / 96 out · session 3f2a9c1e-5b7d-4c11-9a52-0d2b8f6e7a41
```

The first two lines are stdout, the last is stderr. Redirected, stdout holds only the reply:

```text
$ git diff | relavium chat -p - > review.txt
cost $0.0420 · 9,882 in / 611 out · session 7c0e41aa-91d3-4be2-8f10-5a6c2d9b3e77
$ relavium chat -p "summarise README.md" --model claude-haiku-5-5 --json | jq -r .type
session:started
session:context_loaded
session:turn_started
agent:token
…
session:turn_completed
session:cancelled
```

Errors keep stdout empty:

```text
$ relavium chat -p ""
relavium: --print needs a prompt. Pass it as the value of -p, or use "-p -" to read it from standard input.
$ relavium chat -p "x" --continue
relavium: chat: --print cannot be combined with --continue.
$ relavium chat -p "run the tests"
I can read and search files here, but I cannot run commands in print mode.      (a model reply, exit 0)
$ relavium chat -p "summarise src/app.ts"      (the provider is unavailable)
turn failed: provider_unavailable                                                  (stderr, exit 1)
```

The model's own reply is the one that says it cannot run the tests: print mode is read-only (3.7), so a prompt that needs a command gets an honest answer, not a hang.

### 2.7 Idle and help copy

| Place | Change |
|---|---|
| The busy line | `Working… 14s · type to queue · Esc stops the turn` (it said `Working… 14s · Esc stops the turn`) |
| `/help` Keys (`CHAT_KEYS`) | the three rows [chat-session.md](../../../reference/cli/chat-session.md) already names: `queue` (`Enter`: `while a turn runs, queue what you typed to send when it ends`), `sendNow` (`Alt+Enter` or the chord the spike fixes: `stop the running turn and send what you typed`), `queueRecall` (`Alt+↑`: `take the last queued message back into the prompt to edit it`); the existing `stop` verb gains `; queued messages wait`; the `interrupt` verb changes to say the ladder (`clear what you typed, then a paused queue; on an empty prompt press twice to end the chat`), the same row as in chat-session.md |
| `relavium chat --help` | the options of 3.6 and 3.7 with the descriptors' words |
| The Home's first run | unchanged (no queue; none of these flags, and neither instruction flag of unit 3) |

## 3. Technical design

### 3.1 Module map

| Path | Change |
|---|---|
| `apps/cli/src/render/tui/type-ahead-queue.ts` | **new, a fenced data module** (no `ink`, `react` or `node:`): `QueueState`, `reduceQueue`, `nextQueued`, the bounds |
| `apps/cli/src/render/tui/chat-input.ts` | `reduceChatKey` accepts edits and `Enter` while busy (`queue`, `steer`, `take-back` actions); `pasteIsEditable` allows a paste while busy when nothing owns the keyboard |
| `apps/cli/src/render/tui/chat-ink.tsx`, `home-controller.ts` | both hosts apply the queue module (the standalone chat and the Home's chat); the abort path pauses first; `showIdlePrompt` stays visible while busy |
| `apps/cli/src/render/tui/chat-store.ts` | the evidence comment and its recording unchanged in place; a test pins them; the question card's wait (3.4) |
| `apps/cli/src/render/tui/queue-strip.ts` (+ view) | the strip's rows and legend through `legend()` |
| `apps/cli/src/render/tui/chat-keys.ts` | the new `CHAT_KEYS` rows; changed verbs |
| `apps/cli/src/render/tui/tool-review-model.ts` | comment of `APPROVAL_TYPEAHEAD_MS` rewritten ("a key the composer takes or drops"); **no value changes** |
| `apps/cli/src/render/tui/question-card-model.ts` | the typing wait (3.4) |
| `apps/cli/src/commands/descriptors.ts`, `dispatch.ts` | `chat` gains `--model`, `--provider`, `-p, --print`; `buildChatArgs` validates |
| `apps/cli/src/chat/agent-source.ts` | `resolveChatModelFlags`, the flag pair replaces the configured pair |
| `apps/cli/src/commands/chat.ts` (+ a `drivePrint` driver) | `ChatCommandArgs` gains `model`, `provider`, `print`; the print driver and exit mapping |
| `apps/cli/src/chat/session-host.ts` | no change for flags beyond the option plumbing; the print path reuses `buildChatSession` |
| the reseat carry (`commands/chat.ts`, `home/drive-home.tsx`) | the queue travels with the carried transcript, paused |

File names are proposals; the exported names of 3.2 to 3.7 are the contract.

### 3.2 The queue

```ts
// apps/cli/src/render/tui/type-ahead-queue.ts  (pure)
export const QUEUE_MAX_MESSAGES = 8;
export const QUEUE_MAX_MESSAGE_BYTES = 64 * 1024;   // proposed, OD-Q3 (no sent-message bound exists today)
export const QUEUE_MAX_TOTAL_BYTES = 256 * 1024;    // proposed, OD-Q3

export interface QueuedMessage { readonly id: number; readonly text: string; readonly steer: boolean }
export interface QueueState { readonly items: readonly QueuedMessage[]; readonly paused: boolean; readonly nextId: number }

export type QueueEvent =
  | { readonly kind: 'enqueue'; readonly text: string }       // Enter on a plain message while busy
  | { readonly kind: 'steer'; readonly text: string }         // the steer key with a draft: set ahead of the queue with a steer mark; `paused` is NOT changed
  | { readonly kind: 'take-back' }                            // the newest item leaves the queue
  | { readonly kind: 'pause' }
  | { readonly kind: 'resume-send' }                          // Enter at an idle empty prompt with a paused queue
  | { readonly kind: 'discard' }                              // Ctrl+C ladder, /clear
  | { readonly kind: 'released'; readonly id: number }        // the host sent item id
  | { readonly kind: 'release-failed'; readonly id: number }; // an @ file could not be read: back at the head, paused
export type QueueRefusal = 'full' | 'too-long' | 'not-plain';
export function reduceQueue(s: QueueState, e: QueueEvent): { readonly state: QueueState; readonly refusal?: QueueRefusal };

export interface HostFacts {
  readonly turnRunning: boolean; readonly shellBusy: boolean; readonly submitBusy: boolean;   // chatIsBusy's three
  readonly cardOpen: boolean;       // approval, command, question, checkpoint, consent, a Home gate or exit card
  readonly overlayOpen: boolean;    // a popup, a native prompt, the palette, search, the @ picker
  readonly lastEnding: 'clean' | 'stopped' | 'failed' | 'steered' | 'none';
  readonly stopping: boolean;       // the session is ending, or a clear or reseat is building
}
export function nextQueued(s: QueueState, f: HostFacts): QueuedMessage | undefined;
```

`nextQueued` is the **one** function that decides a release; a table test covers every row of ADR-0157 §5:

| Fact | Releases the first message? |
|---|---|
| The last turn completed cleanly | yes, if the rest allows |
| The turn ended by `Esc`, `Ctrl+C` or a checkpoint "stop" | no: the queue is paused |
| The turn ended `failed`, `denied`, `turn_limit`, `budget_exceeded` or any other non-clean outcome | no: paused |
| The turn ended by a steer's own stop | yes: the steered message, whatever the outcome |
| A turn, a `!` command, a compaction or another submit is in flight | no: wait |
| A card, a sheet, a popup, a native prompt, the palette, search or the `@` picker is open | no: wait |
| The queue is paused | no, except a steer-marked head: the steered message is the person's explicit send and releases whatever the pause state; the messages behind it stay |
| A steer was used while the queue was paused | the steered message releases when its turn settles; **the queue stays paused after it** and sends its first message only on `Enter` at the idle, empty prompt |
| The session is stopping | no |

A **clean** ending is `session:turn_completed` with no `error` and no `interruption`. `lastEnding` is computed by the host from that event, from the checkpoint answer and from a `steered` flag the steer sets before it aborts. One message is released per idle moment; the next waits for the next clean ending. `nextQueued` runs at every change of a fact it reads (a turn ending, a card or popup closing, a shell command ending), so a deferred release happens when its reason ends.

**Key handling** (both hosts, in this order; the first rule is today's and must stay first):

1. `store.handleReviewInput(input, key)` runs **first**: it records the key (previous-key time, foreign-key evidence) and lets an open card, question or checkpoint consume it. If it consumed the key, nothing below runs.
2. Overlays that own the keyboard (palette, `Ctrl+R` search, the `@` picker, a popup) take the key as they do now. While busy the palette, search and `Shift+Tab` stay inert.
3. `reduceChatKey(char, key, text, busy)` now returns the editing and motion actions while busy as well as idle, `submit` as `queue` while busy, `steer` for the steer chord, `take-back` for `Alt+↑`; `Esc` while a turn runs stays `abort`; `Shift+Tab` and `Ctrl+T` are unchanged.
4. `queue`: if `pickEnter.holds(now)` (a held `Enter` that chose a file) return; trim; empty returns; a line starting `/` or `!` is refused with `Commands and ! lines run when the chat is idle` and stays in the prompt; a message over the per-message bound refuses (`too-long`); otherwise `reduceQueue(enqueue)`; on `full` the notification `Queue is full (8) · send or edit one first` and the draft stays; on success the editor clears and `submitGen` is bumped (a pending `@` read must not re-inject).
5. `steer` is live only when `turnRunning` (not a shell command or a compaction), the trimmed draft is non-empty and plain, and no card, sheet, popup or overlay is open. In **one synchronous step**: `reduceQueue(steer)` (the draft is set ahead of the queue with `steer: true`; **`paused` is left exactly as it was**, so a steer never un-pauses, releases or clears the queue), set `lastEnding = 'steered'`, then signal the abort the `Esc` path performs.
6. `abort` (`Esc` while a turn runs) and the first `Ctrl+C` (the interrupt keymap) call `reduceQueue(pause)` **before** the abort is signalled, in the same synchronous step, for the reason ADR-0115 orders reject before abort: the turn's settle can run in the same stack and a release must not win that race. `Esc` is never "clear the draft".
7. A release builds the outbound message with `buildOutbound(text, attachments)` **at release time** (so an `@` file is read then, through the same read floors as a typed submit, and the model gets the file as it is then) and goes down the **same** submit path as an `Enter` (`appendUser`, input history, the persister), except that it records no key evidence. A release whose `@` file cannot be read calls `reduceQueue(release-failed)` (the message returns to the head, the queue pauses) and says why in one line; nothing is sent.
8. At an idle prompt with an empty draft and a paused queue, `Enter` is `resume-send`: it releases the first message and un-pauses. With a non-empty draft it sends the draft as today and leaves the queue paused.

**Carrying the queue.** `/clear` and `/resume` discard it (`/clear` says `Cleared · 3 queued messages discarded`; nothing was queued if the chat was idle). A `/models` reseat keeps it, **paused**, and says `3 queued messages kept and paused · they will go to the new model` (the conversation continues; the person decides). Leaving the chat, a crash or a closed terminal loses it. It is never written: no `history.db` row, no session record, no event, no input-history entry before release, no export, no `/copy`. The plain, `--json` and `-p` drivers have no composer and no queue; the Home has none either.

### 3.3 The evidence rules and the guard table

**Rule.** Every key and every paste that reaches the chat is evidence of typing, whatever the composer then does with it. The recording stays where it is (`handleReviewInput` for keys, `noteForeignInput` for pastes) and happens **before** the composer, the queue or a card sees the input. The premise of [ADR-0129](../../../decisions/0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) note 9, that the composer drops a key while a turn runs, no longer holds (ADR-0157 amends it); the comments on `APPROVAL_TYPEAHEAD_MS` and in `handleReviewInput` are rewritten to say "a key the composer takes or drops". The sources, named so none is forgotten: a printable key kept in a draft, `Enter` that queues, deletions and motions, history recall, the `@` picker's keys, a paste, the steer chord, the queue chords, and every key a sheet swallows (which also restarts the 1.5 s window). **A release is not a key**: sending a queued message is a host action, no evidence, no answer and no reset of any guard; a turn started by a release meets its cards with the full guards counted from the person's last real key.

**Invariants, each a test with its mutation** (`I1` to `I9`):

| # | Invariant |
|---|---|
| I1 | No path from the composer, the queue or a paste reaches `answerApproval`, `settleQuestionWith`, `settleCheckpointWith` or any popup's chord step |
| I2 | While any sheet is open the composer receives no key and no paste; draft and queue are byte-identical when it closes |
| I3 | The steer and queue chords are not in `isAffirmativeReviewKey`, are ignored by every card reducer, and are foreign keys at a card; `Alt+Enter` is never the Enter that confirms a `Ctrl+G` or `Ctrl+O` step (`isAlwaysConfirmKey` already requires `!key.meta`; the popup reducers' `plainEnter` likewise) |
| I4 | A key the composer accepts still records `lastForeignKeyAt` (the mutation moves the recording into the drop branch and must fail the corpus) |
| I5 | A release records no key, answers nothing and resets no guard; it never sets `lastResolvedAt` |
| I6 | Only plain messages queue; a `/` or `!` line never enters the queue |
| I7 | The queue never reaches disk, an event, the input history before release, the export or `/copy` (a sentinel string) |
| I8 | A stop or a failure pauses; only a clean ending or a steer's own stop releases; the pause precedes the abort |
| I9 | The send-now key is not an answer chord (`Ctrl+Y`, `Ctrl+G`, `Ctrl+O`, `Ctrl+N`, `Ctrl+R`), not a key the editor or the question card owns (`Ctrl+A`, `Ctrl+E`, `Ctrl+J`, `Ctrl+K`, `Ctrl+U`, `Ctrl+W`, `Ctrl+T`, `Ctrl+S`), not `Esc` or `Ctrl+C` |

**Every guard against type-ahead** (values are read from the code and are **unchanged**; this table is the checklist the corpus runs):

| Guard | Constant and home | Counts from | Under type-ahead | Test |
|---|---|---|---|---|
| Dwell, 400 ms | `APPROVAL_SETTLE_MS`, `tool-review-model.ts` | the first acknowledged frame of the card | unchanged; a card opened by a release still waits it out | a release opens a card; `Ctrl+Y` at 399 ms is refused |
| Quiet gap, 300 ms | `APPROVAL_QUIET_MS` | the previous key of **any** kind | every typed-ahead key, `Enter` that queues, the steer chord and `Alt+↑` are keys and move it | a chord 299 ms after a queue `Enter` is refused |
| Typing window, 1.5 s | `APPROVAL_TYPEAHEAD_MS` | the last **foreign** key (a key no card has use for) | a key the composer now **keeps** is still foreign; a paste stamps it before the paste gate; a key a sheet swallows restarts it | the corpus below; mutation I4 |
| Lockout, 2 s | `APPROVAL_LOCKOUT_MS` | the last key-resolved card; a refused affirmative restarts it | a release is not a key and never sets or clears it; held keys onto the next card stay refused | a held `Ctrl+Y` across two cards, with a release between |
| Confirmation, 0.8 to 5 s | `APPROVAL_CONFIRM_MIN_MS`, `APPROVAL_CONFIRM_MAX_MS` | the first `Ctrl+G` or `Ctrl+O` | the second step is `Enter` with no key between; `Alt+Enter` and `Esc` then `Enter` are not it; typed text between cancels | `Ctrl+G`, then `Alt+Enter`: no grant |
| Question settle, 250 ms, plus the new wait | `QUESTION_SETTLE_MS`; ADR-0157 §8 | the card's visible frame; the last foreign key before it | see 3.4 | the question-card suite |
| `@` pick `Enter` lockout, 2 s | `PICK_ENTER_LOCKOUT_MS`, `attachments.ts` | the `Enter` that chose a file | the same `pickEnter.holds` check precedes **enqueue** and **steer**, so a held `Enter` queues and steers once | a held `Enter` at the picker queues nothing |
| Interrupt arm, 2 s | `INTERRUPT_ARM_WINDOW_MS` | the first `Ctrl+C` | `Esc` never arms; the idle ladder is draft, then a paused queue, then arm | the ladder table test |
| Paste gate | `pasteIsEditable` | the host's flags | allows a paste while busy **only** when no card, question, checkpoint, sheet, popup or overlay is open; still refuses at an approval | the gate table; a paste with `\x19` is text |
| Measured-frame acknowledgement, wait clock | `transcript-acknowledgement.ts`, `sheet-frame.ts` | the sheet's frame; display state | the strip is not drawn under a sheet; no queue change alters a frame; the clock never reads the queue | the existing floor pins re-run, not rewritten |

**The typed-ahead corpus.** A timeline simulator with an injected clock drives the real store and hosts: keys at 300, 200 and 130 ms per key (the speeds ADR-0129 measured), a card opening during the sentence, a paste arriving first, `Esc` then `Enter` inside the terminal's escape window (which arrives as the steer chord), a held `Enter`, a held steer chord, a held `Ctrl+Y` repeating onto the next card, a release that opens a card, a sheet opening and closing around a draft and a queue, and a queued message whose text is `y`, `a`, `n`, `c` or `Ctrl+Y` as a paste. The assertion in every row: **no card is answered and the draft and queue are intact**. Plus the mutations of [section 6](#6-test-plan).

### 3.4 The agent's question card waits out the typing that came before it

The question card has no lockout layer (its digits choose an option; any printable key starts the person's own answer after 250 ms). With type-ahead the common case is that the person is mid-sentence when it opens. **Rule** (ADR-0157 §8, OD-Q2, recommended): when the card opens it records the time of the last foreign key before it; until 1.5 s have passed since, every key except the stop keys (`Esc`, `Ctrl+C`) is swallowed with the hint `Typed keys are ignored for a moment`, and each swallowed key restarts the wait; afterwards the card behaves as today and its own keys never restart it. A person who was not typing waits for nothing. The card keeps its rule label `Question from the agent · not an approval` and its `│ ` gutter. This is the one change this unit makes to a card; it touches `question-card-model.ts` and `reduceQuestionKey`'s inputs, not the approval card.

### 3.5 The steer key and the key-capture spike

**Spike protocol** (work step 1; no product code; a developer probe under `tools/`, proposed `tools/key-capture/probe.mjs`, in the manner of `tools/native-fs/metadata-policy-probe.mjs`): the probe puts the terminal in raw mode, prints the **hex bytes** of every chunk, and mounts a minimal Ink `useInput` that prints the parsed key flags. For each cell press, ten times each: `Enter`, `Alt+Enter`, `Alt+↑`, `Alt+S`, `F2`, `Ctrl+Enter`, `Shift+Enter`; then `Esc` followed by `Enter` at 20 ms and at 300 ms. Record the bytes, whether the **terminal itself** acts on the chord (full screen, a menu, a tab), and the Ink flags (`meta`, `return`, `upArrow`, a function-key flag if Ink 7 has one). Terminals: tmux (default and `xterm-keys on`), iTerm2, Terminal.app, the VS Code integrated terminal (macOS, Windows, Linux), Windows Terminal (PowerShell and cmd), GNOME Terminal or Konsole (best effort), each **directly, inside tmux, and over SSH**, with the Option-as-Meta setting on and off where the terminal has one, and under `LC_ALL=C`. Results table (to be filled; nothing below is a result):

| Terminal | Setting | `Enter` | `Alt+Enter` bytes | Terminal acts itself? | Ink `meta`+`return` | `Alt+↑` bytes | Ink `meta`+`upArrow` | Verdict |
|---|---|---|---|---|---|---|---|---|
| tmux | default | | | | | | | |
| tmux | `xterm-keys on` | | | | | | | |
| iTerm2 | Option as Esc+ off / on | | | | | | | |
| Terminal.app | Option as Meta off / on | | | | | | | |
| VS Code terminal | default | | | | | | | |
| Windows Terminal | default | | | | | | | |
| Linux terminal | default | | | | | | | |
| each of the above over SSH | | | | | | | | |

**Hypotheses the spike must confirm or refute** (unverified): Windows Terminal binds `Alt+Enter` to full screen by default; macOS terminals deliver `ESC CR` for `Alt+Enter` only with Option treated as Meta; an editor's integrated terminal may bind the chord for itself. None of these is assumed.

**Decision rule.** The steer key is `Alt+Enter` **iff** it arrives as `ESC CR`, is not consumed by the terminal, and Ink parses it as `meta`+`return` on tmux, iTerm2, the VS Code terminal and Windows Terminal **at their default settings**. If a documented one-time setting makes it work on the failing terminals, it still ships and the reference names the setting. Otherwise the unit picks from the candidates below, in this order, the first that passes the same four terminals with no collision; if none does, **the unit ships without a steer key** (the cut line): the strip omits `send now`, `Esc` then `Enter` remains the documented way, and nothing else changes.

| Candidate | Answer chord? | Owned by editor or question card? | Habit collision | Terminal risk |
|---|---|---|---|---|
| `Alt+Enter` | no | no | none | binding by the terminal; Option-as-Meta |
| `Alt+S` (ADR-0157's candidate) | no | no | none (the question card's skip is `Ctrl+S`, a different key) | Option-as-Meta; a composed character on macOS defaults (`ß`) |
| `F2` | no | no | none in the chat | the Fn key on laptops; Ink 7 must surface it |
| `Ctrl+Enter` | no | no | none | arrives as `Enter` without a keyboard-protocol terminal: unusable as a primary |
| `Ctrl+F`, `Ctrl+L`, `Ctrl+Q` | no | no | **readline habits** (forward character, clear screen, resume flow): an accidental press would stop a turn | rejected on that ground alone |

`Alt+↑` (take back, OD-Q1) is measured in the same table with the same rule; its fallback is a bracketed chord from the same list, and without one the take-back is `↑` on an empty prompt only while the queue is non-empty (shadowing history recall until the queue is empty), recorded as the fallback.

### 3.6 `chat --model` and `--provider`

**Descriptor.** `chat`'s entry in `COMMAND_DESCRIPTORS` (the one authored authority of [ADR-0110](../../../decisions/0110-cli-diagnostics-and-discovery-have-explicit-compatibility.md)) gains, beside `--agent` and `--continue`:

```ts
{ binding: 'model', spellings: ['--model'], deprecatedSpellings: [], arity: 'required', type: 'string', repetition: 'single',
  negated: false, required: false, placeholder: 'id', conflicts: ['agent', 'continue'], model: false,
  description: 'use this model for the built-in chat agent (a fresh chat; not with --agent or --continue)' },
{ binding: 'provider', spellings: ['--provider'], ..., placeholder: 'id', conflicts: ['agent', 'continue'], model: false,
  description: "the provider that serves the model (default: the one that offers the model)" },
```

`--agent`'s and `--continue`'s `conflicts` lists gain `model` and `provider` (the declarations are two-sided). `model: false` keeps the frozen legacy 24-command manifest unchanged, as `--continue` does; the versioned discovery projection (`--help --json`) shows both. The two-way grammar drift tests (commander to dispatch and back) and the manifest description guard cover the new options. `chat resume` declares neither (a saved session binds its frozen agent snapshot): the unknown option there gets the static parser hint, no token echoed. The Home takes none of them, and neither of unit 3's two instruction flags.

**Resolution** is [commands.md](../../../reference/cli/commands.md)'s list, restated here as the build order (the first rule that applies):

1. **Pure checks first, in `buildChatArgs`**, before anything reads a key or opens a store: an empty value; `--agent`, `--continue` or `chat resume` with either flag (the declared conflicts normally fire first); `--provider` not in `KNOWN_PROVIDER_IDS` (`unknown provider`, the value never repeated). Each is exit `2` with the fixed sentence of 2.5.
2. **Both given:** the merged catalogue the `/models` picker reads (`catalogModel`, live and static, lowercase lookup) must list that id for that provider, and the provider must have a usable key; otherwise exit `2` (`no model matches`). A model the catalogue does not list (a custom endpoint's id, a live-only id) is **refused**: the flag selects, it never adds.
3. **`--provider` alone:** that provider's starter model (`KNOWN_PROVIDERS[id].starterModel`, the one starter table), and a usable key for it.
4. **`--model` alone:** the id must be offered by **exactly one** provider that has a usable key. Several: exit `2` (`offered by more than one provider`). None: exit `2` (`no model matches`).
5. **Precedence.** The flags replace the configured pair as a unit: the result beats `[chat].default_model` and `default_provider`, `[preferences].default_model` and the key-aware starter; `--model` never reuses a configured provider and `--provider` never reuses a configured model. The flags are **never written** to a config file, and the Home's default is untouched.
6. The result feeds `resolveChatAgentSource` (`defaultChatModel`'s inputs) and `buildDefaultChatAgent(model, effort, provider)`; the existing `assertProviderKey` then runs with the surface's own wording (the standalone chat names the Home; a script names `relavium provider set-key`).

**No side effects before validation.** Rules 1 to 4 read only the catalogue and the boolean "does this provider have a usable key" question the build already asks (the build's `hasKey` presence check, asked once per provider, which never returns a key); no session row is written, no MCP server is connected, nothing leaves the machine. A test with spies pins that a refused flag leaves the session store, every key value, the MCP layer and the network untouched (ADR-0110 acceptance).

**Interplay with resume (decided here, OD-U7-2).** `--model` and `--provider` are **refused** with `--continue` and are not options of `chat resume`. Reason: [MVP-11 §5.5](../mvp-11.md#55-security-invariants-the-floor-that-does-not-move) rule 13 requires that data leaving for another provider is said before it leaves, and the `/models` reseat states that the conversation text and the content-free receipts go to the other provider; a flag would move a saved conversation to a different provider silently. The remedy is already in the product: resume, then `/models`. A resume that opens on the reseat's disclosure line is a later increment.

### 3.7 `chat -p`

**Grammar.** `relavium chat -p <prompt>` or `-p -` (the prompt read from stdin). Descriptor: `{ binding: 'print', spellings: ['-p', '--print'], arity: 'required', placeholder: 'prompt|-', conflicts: ['continue'], … }`; a lone `-` is accepted as the option's value (a test pins it, with a prompt that begins with `-`). It composes with `--agent`, `--model`, `--provider`, `--cwd`, `--config`, `--allow-fs-root`, `--json`, `-q`, `-v`, and unit 3's `--trust-instructions` and `--no-instructions`; it conflicts with `--continue`. `chat resume` has no `-p`. There is no root-level `relavium -p` (OD-U7-1).

**Never interactive.** `-p` is a non-interactive surface **even on a TTY**: no Ink mount, no palette, no popup, no sheet, no first-run provider setup. The derived fact `interactive = chatIsInteractive(io, global) && print === undefined` is computed once in the dispatcher and threaded to every reader of it (the named function stays pure and gains an optional input); a test spies that Ink is never mounted under `-p` on a pseudo-terminal.

**Algorithm.**

1. `buildChatArgs` validates (3.6) and the print rules: the value is non-empty after trimming for an argv prompt; `-p -` reads stdin; both flags of unit 3 together are refused (exit 2). An empty prompt is `--print needs a prompt. Pass it as the value of -p, or use "-p -" to read it from standard input.`
2. `-p -`: if stdin is a TTY, print `STDIN_PROMPT_NOTE` to stderr (the same sentence `agent run` prints) and read to EOF; decode UTF-8 through a `StringDecoder` (the reader `agent run` uses, `readAllStdin`); **bound 1 MiB** (OD-U7-8; commands.md says the same: the `agent run` reader has no bound today, so this unit adds it for `-p -` and recommends the same for `agent run`): more is exit 2 `the prompt is over 1 MiB`; empty or white space only is exit 2 with the sentence of rule 1 (`--print needs a prompt. Pass it as the value of -p, or use "-p -" to read it from standard input.`, [commands.md](../../../reference/cli/commands.md)'s string). An argv prompt reads **no** stdin: a piped stdin with a prompt argument is ignored, never read (a process whose stdin never closes must not hang; OD-U7-4). To include piped content use `-p -`.
3. The prompt is **literal**: no `/` command, `!` shell escape or `@` mention processing (a prompt that begins `/help` is sent to the model). It is not sanitised on the way in (every drawn sink sanitises, as for typed text).
4. Build the session exactly as a fresh chat does (`chatCommandBody`'s prepare path: config, key preflight, MCP consent, instructions, persister, effect journal), so the persister, the journal and the session lifetime owners are the chat's and not a second copy (`agent run` is the precedent for how a copy loses a field). The recommended mechanism is a `drivePrint` driver selected by `selectChatDriver` when `print` is set, with a literal send on the driver context (`processLine` reads `/`), and `chatCommandBody` mapping its outcome to an exit code instead of `chatEnded`.
5. **Mode and approvals.** The effective mode is `ask`; `nonInteractiveApprovalPrompt('in print mode')` is the prompt; `interactive: false` hides every governed tool (writes, `run_command`, network, MCP, OS actions) and `ask_user`; a call that names one anyway is refused with the *unavailable* text that returns to the model ([ADR-0117](../../../decisions/0117-a-denied-tool-call-returns-to-the-model.md)). What remains is reading, listing and searching, `git_inspect` and the skill-reading tools (no `ask_user`, `propose_note` or `recall_note`): print mode is **read-only by design** (OD-U7-5), so unit 6's tools never run here, and the reviewer ([unit 9](unit-9-reviewer.md)) acts only in `auto`, so it never runs here either. `--no-alt-screen`, `--no-mouse` and `--color` are accepted and inert. The cost cap, the turn cap and `[chat].max_tool_turns` (the hard stop where nobody can answer a checkpoint) govern it as they govern a plain chat.
6. **Instructions, rules and skills** run on unit 3's headless rule: only a source whose exact current hash has a person's approval loads; no ledger line is written; `--trust-instructions` loads all for the invocation and writes nothing; `--no-instructions` discovers nothing. The stderr lines are the headless rows of [instruction-files.md](../../../reference/cli/instruction-files.md#7-notices)'s notice table, word for word (for example `Instructions not loaded: AGENTS.md has no approval for its current content. --trust-instructions loads it for this run.`, and `Instructions loaded without asking (--trust-instructions).` under the flag). No instruction outcome changes the exit code. `-q` keeps the lines that name a skipped source (safety output) and drops the rest (OD-U7-9). In `--json` the counts ride `session:context_loaded`.
7. **Send and render.** `session.start()`, then the one turn. **Text mode** (a terminal or a redirect alike): assistant text is collected, the buffer is reset at every `agent:tool_call`, and on a clean completion the **final reply is printed once** with one trailing newline: **stdout is the final reply and only the final reply** (commands.md's rule; OD-U7-3 records the streaming alternative as later). No tool rows, no spinner; `-v` adds one stderr line per tool call. Text goes through `stripTerminalControls`, with no markdown rendering. A turn that produced no reply text prints nothing and says `note: the turn ended without reply text` on stderr. Reasoning tokens are never printed. A classified turn error prints `turn failed: <code>` on stderr (a fixed hint line may follow) and nothing on stdout. **`--json`:** every session event as one NDJSON line on stdout (`stringifyJsonLine`), as `chat --json` and `agent run --json` do, starting `session:started`, `session:context_loaded`, `session:turn_started` and ending with the one terminal `session:cancelled`; stdout is pure; diagnostics go to stderr; no human cost line.
8. **The footer (text mode, stderr, not under `-q` or `--json`):** `cost $0.0031 · 1,204 in / 96 out · session <full id>`. The amount is formatted by `formatUsd` and carries the same qualifier words the chat's `/cost` uses when coverage is incomplete or a price is unknown (`unavailable` where it cannot be shown exactly); the session id is **full** (the resume command needs it; `shortId` is for labels only). `-v` adds the model in use.
9. **Finish.** `session.cancel()` closes the session (the session is `ended` and resumable, as `/exit` leaves it); the persister has already written the turn; teardown stays with the original invocation owners.

**Persistence.** A normal chat session: the user message, the final assistant text, the costs, the content-free receipts, an interruption marker if a signal stops it; `chat-list` shows it, `chat resume <id>` continues it, `/export` and `chat-export` export it. There is no way to opt out in MVP-5 (OD-U7-6): a CI loop of `-p` calls grows `history.db`; the retention and deletion of sessions is the existing product's.

**Exit codes** (reused, not new; the same table as `agent run`):

| Code | When |
|---|---|
| `0` | the turn completed without a classified error (a model reply that refuses a task is still `0`) |
| `1` | a classified turn error (`session:turn_completed` carries an `error`: provider failure, `context_overflow`, `budget_exceeded`, `turn_limit`, `tool_failed`) |
| `2` | an invalid invocation: empty or oversize prompt, a refused flag combination, an unknown provider or model, a missing key, an unapproved stdio MCP server declared by `--agent` (the surface cannot ask; there is no `--allow-mcp-stdio` on `chat`, OD-U7-7) |
| `9` | CLI infrastructure failure, including output delivery (`EPIPE`) |
| `128 + signo` | a termination signal (`130` on `SIGINT`: the first cancels cooperatively) |
| never `3`, `4`, `5` to `8` | the chat-ended code `4` is the REPL's; `5` to `8` are workflow receipt and effect health, which this surface has none of |

### 3.8 Configuration, events, schemas

None. No config key, no event, no table, no migration; `--model`, `--provider` and `-p` are flags, the queue is memory, and `-p` emits the existing session events. The per-message and per-queue bounds are constants of the pure module (OD-Q3), not settings.

## 4. Security

**Floor, as it applies here** ([MVP-11 §5.5](../mvp-11.md#55-security-invariants-the-floor-that-does-not-move) rules 1 to 3, 11, 12, 15): an approval is answered only by a Ctrl chord; `Esc` and `Ctrl+C` never approve; the guards are unchanged; headless refuses every governed call; one owner of the chords at a time; the wait clock is display state. S3 (headless fails closed on the exact approved hash) and S8 (a repository cannot set a flag or a mode) are unit 3's and this unit's `-p` inherits them.

| # | Threat | Handling | Residual |
|---|---|---|---|
| Q1 | Typed-ahead text lands on a card that opens during the sentence | the evidence is recorded before the composer decides; the 1.5 s window, 300 ms quiet gap, 400 ms dwell and 2 s lockout are unchanged; the corpus | the guard's own limit: a person who types for longer than 1.5 s without a pause is typing, not answering |
| Q2 | The composer becomes a hiding place for answer keys | a sheet receives every key; the composer receives none; keys at a sheet are dropped, not buffered | none |
| Q3 | The steer chord is mistaken for, or becomes, an answer | not in the affirmative sets; ignored by every card reducer; never the `Enter` of a confirmation (`!key.meta`); a fast `Esc` then `Enter` arrives as the chord and is a no-op at a card | the card stays pending; the person presses `Esc` again |
| Q4 | A queued message sent unseen into a conversation that went wrong | release after a clean ending only; a stop or a failure pauses; one message per idle moment; at most 8, each written by the person | the message is the person's own text under the person's own mode |
| Q5 | A queued `/` or `!` line runs unattended | refused at enqueue; the queue holds plain messages only | none |
| Q6 | A held key chains sends or steers | the steer acts on the draft only (empty after the first press); a held `Enter` queues one line; `pickEnter.holds` precedes both | none |
| Q7 | Queued text reaches disk or another provider early | memory only, never an event, row, export or `/copy`; nothing reaches the model before release; a reseat keeps it paused and says where it will go | a crash loses it (by design) |
| Q8 | A paste forges host chrome or a key token in the strip | the strip draws through the composer's display path (controls and bidirectional marks handled, host glyphs blanked) | none beyond the surface language's own limits |
| Q9 | The agent's question is answered by the rest of a sentence | the 1.5 s wait after the last foreign key (3.4) | a person who was not typing waits for nothing |
| F1 | A flag moves a saved conversation to another provider silently | `--model`/`--provider` are refused with `--continue`; `/models` keeps its disclosure | none |
| F2 | A repository or the environment sets the flags | flags are invocation-only; no config key, no environment variable | none |
| F3 | An error echoes hostile text from the value | the diagnostics are fixed sentences that never repeat what was typed; the shared error renderer still sanitises every message | none |
| P1 | `-p` approves or runs something with nobody to ask | the effective mode is `ask`; governed tools are hidden; a forced call is refused as unavailable; `ask_user` is not offered; no stdin read when a prompt is given | none |
| P2 | `-p` reads piped content as instructions | an argv prompt reads no stdin; `-p -` is the person's own pipe and is the **prompt**, not framed context; file contents the model reads are tool results | prompt injection through a file the model chooses to read: the product's general posture |
| P3 | `-p` loads an unapproved instruction file in CI | the exact-hash rule; no ledger write; `--trust-instructions` is the explicit, visible, unrecorded exception | a script that passes the flag trusts the checkout |
| P4 | stdout is polluted with progress or hostile terminal text | text mode prints the final reply through `stripTerminalControls` and nothing else on stdout; `--json` uses `stringifyJsonLine` | none |
| P5 | An unbounded stdin exhausts memory | `-p -` is bounded at 1 MiB | none |
| P6 | Persisting every `-p` run grows the database | existing session retention | no opt-out in MVP-5 (OD-U7-6) |

**Hostile corpus.** Key and paste timelines of 3.3; queue text and paste payloads containing escape sequences, a bidirectional override, a zero-width character before a glyph, `\r` and `\n`, a line that reads `[Ctrl+Y] Allow` or `Queued 3 · next when this turn ends`, a line of host glyphs, a 64 KiB and a 64 KiB + 1 message, 8 messages of 32 KiB, a message with a deleted `@` marker, a model id of control characters, a 4 KiB model id, `--provider` values with shell metacharacters (they are never run), a `-p` prompt of NUL bytes and of invalid UTF-8, a prompt that begins with `-`, `/` and `!`, and a stdin that never closes while a prompt argument is given.

**Is a separate security sitting warranted? Yes**, and it is part of the tier, for three reasons: the unit changes the premise of the input guards ("the composer drops the key"), which is the control behind the chord rule; it adds a second path from typed text to the model (the release); and `-p` is the first unattended path that starts a persisted, model-driven session from a script. **Where it attaches:** one sitting, after review round 2 and on the last fix wave (one unit, one review cycle). Scope: the evidence recording and its order; the sheet-owns-the-keyboard rule and the dropped keys; the steer chord's reach at every card and popup chord step; the abort-after-pause order; the release table and the lifecycle; the paste gate change; the question card's wait; the flag validation's lack of side effects; the `-p` approval, stdin and instruction paths. Inputs: the corpus run, the mutation results, the guard table, the spike table.

## 5. Performance

Targets for the unit's harness (unit 1's offline baseline harness, extended); a miss is a unit blocker; no wall-clock value is asserted in CI (a test limit is a ceiling on a hang).

| Path | Budget | Method |
|---|---|---|
| A key while busy | at most 1 ms p95 to reduce, apply and draw; `reduceQueue` is O(8); no string work beyond the composer's own | 5,000 keys on a streaming turn with the scripted provider |
| Strip repaint | on events only (an enqueue, a release, a pause, a take-back); no timer; at most four rows | the byte-count test: a pending queue writes nothing between events |
| Streaming throughput | tokens per second with typing unchanged within noise of the baseline | the harness with and without a typist script |
| First paint of the chat | not slower than the baseline by more than 10 ms p95 | the harness's paint phases |
| `-p` start to first request | no extra work over a plain chat; the TUI modules are not loaded (the lazy-load pin `popups/lazy-load.test.ts` stays at its value) | the harness's phases; an import spy |
| `-p` output | the final reply printed once; memory bounded by the model output cap and the 1 MiB prompt | a long-reply test |
| Queue memory | at most 8 messages and 256 KiB | a bounds test |

## 6. Test plan

New tests by name (each regression test is mutation-checked; a `-t` or file filter must **select** the new tests, or every mutant "survives"; tests assert on the side under test, not on the fixture).

| Test file | What it pins |
|---|---|
| `render/tui/type-ahead-queue.test.ts` | `reduceQueue` for every event (`steer` leaves `paused` unchanged); the bounds and refusals; **`nextQueued` for every row of 3.2**, including a steer-marked head on a paused queue; property tests for I6 and I8 and for "a steer never changes `paused` and never releases another message" |
| `render/tui/chat-input-type-ahead.test.ts` | `reduceChatKey` while busy: edits, `Enter` to `queue`, the steer chord, `Alt+↑`, `Esc` still `abort`, `Shift+Tab` and `Ctrl+T` unchanged; idle behaviour unchanged |
| `render/tui/chat-store-evidence.test.ts` | every accepted key kind and a paste record foreign-key evidence; a card, a question, a checkpoint and a sheet swallow keys and the composer and queue are byte-identical afterwards (I2, I4) |
| `render/tui/type-ahead-card-corpus.test.ts` | the timelines of 3.3 against the real store and both hosts with an injected clock: no card answered, draft and queue intact (I1, I3, I5) |
| `render/tui/queue-strip.test.tsx` | the frames of 2.1 and 2.2 at 80×24 and 100×30, alternate and inline, colour on and off; at most four rows; the legend through `legend()`; no write between events; not drawn under a sheet |
| `render/tui/chat-queue-lifecycle.test.tsx` | the `Ctrl+C` ladder; `/clear` discards and says so; a reseat keeps it paused; resume starts empty; the exit hint names the count; steer ordering (pause set before the abort, steer mark, the pause state unchanged); **a steer while the queue is paused releases only the steered message and the queue stays paused until `Enter` on the empty prompt**; a held steer chord sends once |
| `render/tui/chat-queue-release.test.tsx` | release only after a clean ending; paused after `Esc`, `Ctrl+C`, a checkpoint stop, a failure; one message per idle moment; blocked by a card, popup, palette, search, picker; `@` read at release; `release-failed` returns to the head and pauses |
| `render/tui/chat-queue-no-persistence.test.ts` | a sentinel string never appears in `history.db`, an event, the input-history file, the export or `/copy` (I7) |
| `render/tui/question-card-typing-wait.test.ts` | 3.4: the hint, the restart, the stop keys never swallowed, no wait for a non-typist |
| `render/tui/chat-keys.test.ts` (extended) | each new `CHAT_KEYS` row (`queue`, `sendNow`, `queueRecall`) is pressed on a mounted chat **in the state where it is live** (a running turn, a non-empty queue); the changed verbs of `stop` and `interrupt` |
| `commands/chat-flags.test.ts` | the descriptor rows and two-sided conflicts; the validation matrix of 3.6 with the exact messages; no session row, key value read, MCP connect or network call before validation (spies); the discovery projection; the legacy manifest unchanged; `-p -` and a prompt beginning with `-` through commander |
| `chat/chat-model-flag-resolution.test.ts` | precedence; the pair replaces the configured pair; `--provider` alone gives the starter model; `--model` alone with one and with several keyed providers and with none; a pair the catalogue does not list (refused, also for a live-only or custom-endpoint id); the missing-key message per surface; nothing is written to config |
| `commands/chat-print.test.ts` | the algorithm of 3.7: argv and stdin prompts, the bound, the empty prompt, the TTY note, a literal `/help` and `!x`, a stdin that never closes with an argv prompt, the final reply printed once and alone on stdout (a terminal and a redirect alike, no streaming), `--json` pure and ending `session:cancelled`, the exit codes, hidden governed tools and a forced call refused as unavailable, persistence and `chat resume`, the footer shape and the full id, `-q`, `-v`, the instruction rules with and without the two flags (and both together is exit 2), never an Ink mount on a pseudo-terminal |
| `chat-print-e2e` through the built binary with the fixture provider | one run per surface of the table: text on a pipe, text on a TTY (the same single final reply), `--json`, an error exit |

**Existing pins that change on purpose** (each with a recorded reason, none rewritten to pass): `render/tui/chat-input.test.ts` (the `running` returns), the `pasteIsEditable` tests, `chat-native-card-busy.test.tsx` (`chatIsBusy` now also governs the live composer), `chat-keys.test.ts`, the `APPROVAL_TYPEAHEAD_MS` and `handleReviewInput` comments (text only, no value), `commands/descriptors.test.ts`, `discovery.test.ts`, `manifest.test.ts`, `excess-arguments.test.ts`, `dispatch.test.ts`, `commands/chat.test.ts` (the chat suite's count and the plain-driver goldens stay unchanged unless `-p` adds cases in its own file), the legend golden (new producers in `legend-golden/producers.ts`, regenerated only with the diff read) and the surface matrix cells for the chat (`surfaces-chat.ts`). **The floor pins are re-run and never rewritten:** the approval-host suites, the question-card suite, the interrupt-keymap suite, the measured-frame acknowledgement tests and the wait-clock tests. **Run explicitly** (the aggregate gate may stop before them): `pnpm run ci` on a still, committed tree, `pnpm coverage:enforced`, and the secrets controls only if a string they pin moves.

**Mutation checks** (each on a private copy; each must fail a named test): move the foreign-key recording into the branch that drops the key; record only on a drop; let a release set `lastResolvedAt` or `lastForeignKeyAt`; release after a failed or stopped turn; release while a card is open; abort before pausing; let the steer chord count as `isAffirmativeReviewKey`; let `Alt+Enter` confirm a `Ctrl+G`; let the steer chord act on the queue instead of the draft; let a steer un-pause the queue or release a message behind the steered one; queue a `/` line; drop the `pickEnter.holds` check before enqueue; let a paste at a card reach the draft; persist the queue; skip the question card's wait; read stdin when a prompt argument is given; unbound the `-p -` read; print tool-call lines on stdout; exit `4` from `-p`; let a flag pair keep the configured provider; allow `--model` with `--continue`; read a key value before validation; echo the typed value in a diagnostic.

## 7. Work steps

| # | Step | Done when |
|---|---|---|
| 1 | **Gate and spike.** ADR-0157 is Accepted; unit 3's headless rules have landed. Run the key-capture spike (3.5); fix the steer key, the take-back key and the fallback; record the table in the implementation log | The results table is filled; OD-C and OD-Q1 are closed or re-recorded; the maintainer confirms the chord |
| 2 | **The pure module.** `type-ahead-queue.ts` and its tests | The release table and the properties pass; both lists of the data-module fence (`CLI_DATA_MODULES` in `eslint.config.mjs` and `EXPECTED_DATA_MODULES` in `tools/lint-fixtures/assert-fence.mjs`) name it |
| 3 | **The input layer.** `reduceChatKey`, `pasteIsEditable`, both hosts, the evidence comments, the abort-after-pause order, the strip and its legend, `CHAT_KEYS`, the lifecycle (clear, reseat carry, exit hint, the `Ctrl+C` ladder) | The corpus, evidence, lifecycle and release suites pass; the floor pins are green unchanged |
| 4 | **The question card's wait** (3.4) | Its suite passes; the approval card is untouched |
| 5 | **Flags.** Descriptors, `buildChatArgs`, `resolveChatModelFlags`, the messages | The flag matrix passes with no side effect before validation; the drift guards pass |
| 6 | **`-p`.** The driver, the literal send, the output modes, the exit mapping, persistence, the footer, the headless rules | The print suite and the end-to-end runs pass; Ink is never mounted under `-p` |
| 7 | **Docs, pins, golden, matrix.** The reference updates of section 10; the regenerated golden with the diff read | Links resolve; no spec is restated twice |
| 8 | **Gate and review.** `pnpm gate` on a still tree; the harness numbers of section 5; review round 1 (correctness, security, observation by driving the built CLI with a keychain stub and a fake provider, test-quality mutation, docs-truth) with five new agents; fix waves; round 2 with new agents; the **security sitting** on the last fix wave; a test-gap wave | No blocker, high or medium finding open; the sitting's findings fixed; section 8 met |

## 8. Acceptance criteria

1. **No card is answered by typed-ahead input** across the whole corpus of 3.3, in the standalone chat and in the Home's chat, with the queue empty, non-empty and paused.
2. Every guard of the table keeps its constant, its origin and its behaviour; the floor pins are green **unchanged**; the evidence mutation fails the corpus.
3. While a sheet is open the composer receives no key and no paste; the draft and the queue are byte-identical when it closes; keys at the sheet are dropped.
4. The steer and queue chords answer nothing at an approval, a command card, a checkpoint, a question, an MCP consent, a Home card or a popup chord step; `Alt+Enter` never confirms a `Ctrl+G` or `Ctrl+O` step.
5. The queue holds at most 8 plain messages within the byte bounds; `/` and `!` lines are refused; the ninth `Enter` is refused with the exact text; nothing is persisted (the sentinel test).
6. `nextQueued` has a passing test for every row; a stop or a failure pauses before the abort; only a clean ending or a steer's own stop releases; one message per idle moment; a steer never un-pauses, releases or clears the queue (a paused queue stays paused after a steered turn).
7. The strip is at most four rows in both renderers, repaints on events only, is not drawn under a sheet, and its legend is built by `legend()`.
8. The `Ctrl+C` ladder is draft, then a paused queue, then arm; the exit hint names the count; `/clear` discards and says so; a reseat keeps the queue paused and says so.
9. The question card swallows keys for 1.5 s after typing and shows the hint; stop keys are never swallowed; a non-typist waits for nothing.
10. The spike table is filled and the steer key is decided by the rule (or the unit ships without one and says so); every new `CHAT_KEYS` row is pressed in its live state.
11. `--model`/`--provider` follow 3.6 exactly: every refusal row has its exact sentence (never repeating typed text) and exit `2`, with no session row, key value read, MCP connect or network call before validation; they are refused with `--continue` and `--agent`; the pair replaces the configured pair; nothing is written to config.
12. `-p` follows 3.7: never interactive (Ink never mounted), governed tools hidden, a forced call refused as unavailable, the prompt literal, an argv prompt reads no stdin, `-p -` bounded at 1 MiB, stdout the final reply, printed once and nothing else (a terminal and a redirect alike), `--json` pure and ending `session:cancelled`, the footer on stderr with the full session id, the session persisted and resumable.
13. The exit codes are exactly the table of 3.7; never `4`.
14. The instruction rules hold in `-p`: an unapproved source is not loaded and says so on stderr; `--trust-instructions` loads and writes nothing; `--no-instructions` discovers nothing; both together is exit `2`; the exit code never reflects an instruction outcome.
15. The plain, `--json` and non-`-p` one-shot outputs are byte-stable (the existing goldens pass unchanged).
16. The budgets of section 5 are met on the unit's harness.
17. The security sitting's findings are fixed; the mutation sweep fails every mutant; `pnpm run ci`, the explicit controls and `pnpm coverage:enforced` pass on a still, committed tree.

## 9. Risks and open decisions

**Risks.**

| # | Risk | Likelihood / impact | Mitigation |
|---|---|---|---|
| R1 | No steer key survives the spike on all four terminals | Medium / Low | the cut line: the unit ships without it; `Esc` then `Enter` is the documented path |
| R2 | The evidence recording is later "tidied" next to the code that drops a key | Medium / High | the rewritten comment, the evidence test and mutation I4, the sitting |
| R3 | The prompt block being live during a turn changes many pins at once (the busy hint, `chatIsBusy`, `pasteIsEditable`, `CHAT_KEYS`, the golden, the matrix) | High / Low | listed above; the floor pins are re-run, not rewritten; the golden is regenerated only with the diff read |
| R4 | A person types through an approval and loses the keys typed after the card opened | Medium / Low | by design (a hidden buffer is worse); the draft typed before stays; the card says why once through its existing note |
| R5 | `-p` runs accumulate sessions in `history.db` | Medium / Low | existing retention; OD-U7-6 records the opt-out as open |
| R6 | `-p` read-only surprises someone who expects edits | Medium / Low | the reference says so; the model says it cannot; OD-U7-5 |

**Where this plan refines ADR-0157 or settles what it left open:**

| # | Item | Choice |
|---|---|---|
| 1 | The paste gate | a paste is allowed while busy when nothing owns the keyboard (ADR-0157 says the composer is live: characters, motions, history, the picker and paste); still refused at every card |
| 2 | `Alt+↑` fallback | if no bracketed chord passes the spike, `↑` on an empty prompt takes the newest message back while the queue is non-empty |
| 3 | Steer's `lastEnding` | a `steered` flag set before the abort, so the release table's row has one source |
| 4 | A reseat's notice and a failed release's notice | `3 queued messages kept and paused · they will go to the new model`; the failed-release line names the unreadable `@` path through the popup scrub |
| 5 | The `-p` surface | `chat -p` only; stdout is the final reply, once, terminal or redirect; no implicit stdin read; read-only; persisted; a cost footer on stderr (not under `-q` or `--json`); `-p -` bounded at 1 MiB; commands.md and chat-session.md say the same |

**Open decisions.**

| Id | Question | Recommendation | Settled by |
|---|---|---|---|
| OD-C | `Alt+Enter` as the steer key | decide from the spike (3.5) | the spike; the maintainer confirms |
| OD-Q1 | The key that takes a queued message back | `Alt+↑`, fallback in refinement 2 | the spike |
| OD-Q2 | The question card's typing wait (3.4) | yes | the maintainer |
| OD-Q3 | The byte bounds of the queue (64 KiB a message, 256 KiB in all) | as proposed | the maintainer |
| OD-Q4 | The `Ctrl+C` ladder, which amends the idle row of the interrupt keymap | yes | the maintainer |
| OD-Q5 | Injecting a steer message at a tool-round boundary | not planned; a later ADR amending turn identity | later |
| OD-U7-1 | A root-level `relavium -p` shorthand | no; `chat -p` is the one home (the root opens the Home) | the maintainer |
| OD-U7-2 | `--model`/`--provider` on resume | refuse now; later a resume that opens on the reseat's disclosure | later |
| OD-U7-3 | Stream the reply to a terminal as it arrives (the plain driver does) instead of printing it once at the end | once at the end now (commands.md's rule); streaming is a later option, with a flag | the maintainer |
| OD-U7-4 | Read piped stdin when a prompt argument is also given | no; use `-p -` | the maintainer |
| OD-U7-5 | Print mode is read-only; a `--mode` option for print later (an operator authority, never a repository's) | read-only now | later |
| OD-U7-6 | A way to skip persistence for CI | none in MVP-5 | after use is seen |
| OD-U7-7 | `--allow-mcp-stdio` on `chat` when `-p` is present | not now; an `--agent` that declares an unapproved stdio server exits `2` | later |
| OD-U7-8 | The 1 MiB bound of `-p -` | as proposed | the maintainer |
| OD-U7-9 | `-q` and the instruction skip lines | keep the lines that name a skipped source | the maintainer |

## 10. Documentation to update on landing

The status mirrors change together at landing (the list is the appendix of documents to update in [mvp-5.md](../mvp-5.md)); this unit's own landing commit updates:

- `docs/reference/cli/chat-session.md`: the type-ahead section (the queue, the strip, the keys, the release rules, the lifecycle), the paste-gate sentence, the `Ctrl+C` ladder row in the interrupt keymap, the question card's wait, the `CHAT_KEYS` verbs, the `-p` section and the `--model/--provider` entry paragraph.
- `docs/reference/cli/commands.md`: the `chat` row and options (`--model`, `--provider`, `-p, --print`, and unit 3's two flags with their conflicts), the `-p` section beside `relavium agent run`, the exit-code notes (the same codes, never `4`).
- `docs/reference/cli/home.md`: the "type-ahead deferred" sentence is replaced (the Home still has no queue).
- `docs/reference/cli/accessibility.md`: the strip in the inline renderer.
- `docs/reference/cli/surface-language.md`: the queue's rows of its *MVP-5* section (the key table, the `Queued <n>` words) become rows of its key and copy tables; the page that owns the surface's behaviour is chat-session.md.
- `docs/standards/security-review.md`: a subsection on the input side of the approval guards (the evidence rule, the sheet-owns-the-keyboard rule, the release table) and one on `-p`'s fail-closed path.
- `docs/glossary.md`: type-ahead queue, steer (send now), print mode.
- Dated `> Amended` notes on ADR-0129 note 9, ADR-0115 §1 and ADR-0132, written when ADR-0157 is accepted (the ADR bodies are not edited).
- The Windows evidence runbook: `Alt+Enter` and `Alt+↑` on Windows Terminal and the VS Code terminal, a held `Enter` at a card with a queue, `-p` on `cmd` and PowerShell.
- `docs/roadmap/phases/mvp-5/implementation-log.md`: the unit's entry and the spike table (written as the unit lands, not now).
