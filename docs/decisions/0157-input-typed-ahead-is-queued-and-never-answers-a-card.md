# ADR-0157: Input typed ahead is queued, and it never answers a card

- **Status**: Accepted for implementation on 2026-12-02. The real-terminal evidence for the optional chords is pending. The design has a D64 rigor review and a separate security sitting before implementation acceptance.
- **Date**: 2026-11-29
- **Amends**: [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md) note 9 on the source of foreign-key evidence, [ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md) §1 on queue disposition in the interrupt ladder, and [ADR-0132](0132-the-model-can-ask-the-user-a-structured-question.md) §§3–4 on the question card's input wait (§8 below).
- **Related**: [ADR-0061](0061-cli-input-layer-file-injection-and-shell-escape.md), [ADR-0095](0095-what-an-agent-session-remembers-across-turns.md), [ADR-0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md), [ADR-0122](0122-the-home-is-the-interactive-product.md), [ADR-0136](0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md), [ADR-0145](0145-the-cli-has-one-surface-language.md), [ADR-0147](0147-a-system-started-question-is-a-sheet-with-a-frame-and-a-wait-clock.md), [ADR-0154](0154-the-policy-of-asking-in-auto-classes-families-and-a-decision-record.md), [MVP-5 plan](../roadmap/phases/mvp-5.md), [unit 7 plan](../roadmap/phases/mvp-5/unit-7-input-and-entry.md), [MVP-11 security invariants](../roadmap/phases/mvp-11.md#55-security-invariants-the-floor-that-does-not-move)

## Context

The existing composer drops ordinary typing during a turn. The standalone prompt is hidden while the turn runs, and the paste gate requires the chat to be idle. The maintainer decided to keep up to eight messages and give the operator a send-now action (MVP-5 D95, ruling R11).

Typing during a turn already matters to the approval guards. The standalone store records keys before handing them to the composer. It records pastes after some prompt and popup gates, and the hosted chat's paste path needs the same evidence recording. Moving the evidence into a branch that drops input would weaken the guard as the composer starts accepting keys. The question card has its own exposure because digits select options and printable keys or a paste can open its own-answer field.

A session turn owns its user message through its terminal outcome. An interrupted turn can leave a content-free marker for the model and the transcript. A queued instruction must arrive as its own turn. [ADR-0095](0095-what-an-agent-session-remembers-across-turns.md) [ADR-0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md)

## Decision

Interactive chat keeps the composer live during work whenever it owns the keyboard. A plain message submitted during work joins an in-memory queue. A clean turn permits one automatic release, and the operator can pause the queue or explicitly send the draft after interrupting a turn. The exact [queue behavior](../reference/cli/chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs) and [key table](../reference/cli/surface-language.md#8-glyphs-and-keys) live in the CLI reference.

### 1. Card ownership

A docked approval card, question, checkpoint, consent or other keyboard-owning surface captures the keyboard from the composer. While it is open, the composer and queue retain their contents and the queue strip is hidden. Input the owner does not handle is discarded. A queue action or release cannot answer any card, including a second-step confirmation, and cannot advance its frame, clock or guards. The question card retains its own deliberate answer path after the wait in §8.

### 2. Input evidence

Each real key or paste delivered to an interactive chat host enters its evidence path once, before routing, focus, layout, editable-state or card checks. In particular, the hosted chat must record paste before question handling or the composer gate, and standalone `usePaste` records it before its popup and `acceptsInput` checks. Existing action classification still applies to deliberate card chords. Any composer input or unhandled card input is foreign, including a key kept by the composer, navigation, queue chords and bracketed paste. This preserves both the quiet-gap history and the evidence seen by the next card. A host-driven release changes neither.

The existing 400 ms frame dwell, 300 ms quiet gap, 1.5 s foreign-input window, 2 s lockout, 0.8–5 s confirmation window, picker lockout and question frame settle keep their origins and values. The accepted addition in §8 is a question-specific gate.

### 3. Queue admission

Busy work includes a model turn, a `!` command and another in-flight submit such as compaction. Keyboard ownership is a separate gate. Only plain messages enter the queue, including when it is already paused. Slash and shell lines stay in the draft. Admission includes a pending steer and a release in progress in the eight-item limit, with 64 KiB per item and 256 KiB total. Bounds cover UTF-8 text and retained attachment data, and the existing attachment limits also apply. Capacity or validation refusal keeps the draft and attachments. The queue lives in the host and joins normal history only on a successful submit.

### 4. Attachment ownership

A queue item owns the attachment selection that still belongs to its draft. For a file it keeps the picker-selected handle and provenance. Deleting the marker invalidates that selection and ordinary typed, pasted or recalled path text cannot create it. On release, re-read each selected file through the existing workspace, confidentiality, type and size floor and require its canonical touch to match the selected handle. Use the freshly validated read and its canonical touches in the ordinary outbound builder. Command attachments carry their existing bounded output and provenance. Release does not run the command again. If preparation fails, retain the item at the head as an ordinary queue item, pause and show the failure. Taking an item back for editing restores its attachment selections under the same rules. [ADR-0061](0061-cli-input-layer-file-injection-and-shell-escape.md)

### 5. Automatic release

Eligibility comes only from an ordinary session turn that ends with `stopReason: 'stop'` and neither an error nor an interruption. A shell command or compaction cannot create eligibility. An interrupted or failed operation, a checkpoint stop and session teardown invalidate any existing eligibility. Starting another turn supersedes the previous turn's eligibility.

The host consumes the clean ending before beginning any attachment read or submit. There is one claimed release at a time, and closing a card or another overlay can only unblock an unconsumed release. A stop or teardown can invalidate a claim before outbound submission. Under `auto`, the user's existing policy can let successive queued turns run without asking. The queue discloses this in words and adds no grant or approval shortcut. The count and single-release rule bound the chain to the submitted items.

### 6. Pause and interrupt priority

Set the queue pause and block release before a stopping action can settle its card or signal an abort. A stop at an approval follows the existing rejection-before-abort ordering once the queue has paused. A stop at a question or checkpoint and a session cancellation or signal have the same release boundary. Closing a subview or a question's own-answer field is navigation, and a normal tool rejection that returns to the same turn is a card answer.

An armed second `Ctrl+C` ends the session within the existing arming window even if work has settled and the chat is now idle. When unarmed and idle, each press performs one step. It clears a draft, discards a paused queue on an empty prompt, or arms exit if neither is present. The discard press does not arm. During a turn or shell command the first press pauses, interrupts and arms, and the exit hint gives the queued-message count. Only a successful manual release with idle, empty-prompt `Enter` un-pauses the queue. Sending a new draft while idle leaves it paused. [ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md)

### 7. Send now

Send now acts on a non-blank plain draft while a model turn runs and the composer owns the keyboard. The host first admits the message under all queue bounds, claims one pending steer for the originating turn and clears the draft. It then requests an interrupt without applying the ordinary stop's queue pause. Refusal leaves the draft and work in place. Only that steer stop can authorize its explicit send, and the originating turn must settle before it dispatches. The claim is independent of that turn's reported terminal status and is consumed before preparation. An ordinary stop or teardown takes priority over an undispatched steer. A surviving item whose release fails keeps its position with its steer marker cleared and can be sent by a deliberate retry.

The other items keep their order and pause state. An idle steer chord does nothing, and a held chord cannot send a second draft. A separate `Esc`, followed after the idle prompt returns by `Enter`, gives the operator the same way to send the draft or, on an empty prompt, the queue head. Injecting a correction into a tool round would break turn identity and was ruled out of MVP-5 (OD-Q5). [ADR-0095](0095-what-an-agent-session-remembers-across-turns.md)

### 8. Question wait

On opening, the question card starts from the most recent foreign input. At less than 1.5 s of quiet it swallows keys and paste and says `Typed keys are ignored for a moment`. Each swallowed input restarts that quiet window. Check the prior input time before classifying the current event so that input after the gap can use the card. The existing 250 ms acknowledged-frame settle still applies to choosing, editing or starting an answer. After both gates allow input, paste can edit an explicitly opened own-answer field and never submits it. Card actions after the quiet window do not restart it, and the input still reaches the normal evidence tracker for subsequent cards.

`Esc` and `Ctrl+C` bypass the wait. With the own-answer field open, `Esc` closes that field. At the question list it stops the turn. [ADR-0132](0132-the-model-can-ask-the-user-a-structured-question.md)

### 9. Lifecycle

The standalone chat and the chat hosted by Home share the queue. Home's landing prompt and the plain, JSON and one-shot drivers have no queue. Switching models within the conversation keeps the queue paused and names the provider and model that will receive the messages when explicitly sent. Replacing or ending the conversation discards the queue, and `/clear` and `/resume` report the discard. The [session reference](../reference/cli/chat-session.md#7-type-ahead-queue-messages-while-a-turn-runs) gives the display and lifecycle details.

### 10. Keys and evidence

The [canonical keys](../reference/cli/surface-language.md#8-glyphs-and-keys) include provisional chord identities. OD-C and OD-Q1 are evidence gates for the steer and take-back keys. The real-terminal spike must show that the application receives and distinguishes each chord from ordinary input and card-confirmation keys. Rapid `Esc` and `Enter` can be decoded as one meta-Return, and the spike also checks the separate-event case. A combined event in a card is ignored. Separate events go through normal ownership and stop handling. The documented two-key route waits for idle before the second key. Send now remains on the cut line if no suitable chord is verified.

OD-Q2, OD-Q3 and OD-Q4 are settled in §§8, 3 and 6 respectively. No Unit 7 terminals, tests or security sitting have been run for this design. The simulated cadence in ADR-0129 note 9 is historical evidence for the approval window. Unit 7 must exercise the new paths and record its own evidence. [Unit 7 evidence plan](../roadmap/phases/mvp-5/unit-7-input-and-entry.md)

### Alternatives considered

- **Keep dropping busy input.** The operator would continue waiting to compose the next message.
- **Release after any ending.** Subsequent messages may assume that the preceding turn completed, so only a clean stop can allow automatic release.
- **Pause after every governed action in `auto`.** The accepted policy keeps the operator's selected mode and presents the bounded unattended chain in text.
- **Buffer input while a card is open.** Words meant for a card could be sent later as a model instruction.
- **Queue slash or shell lines.** A deferred command could run against a different state from the one in which it was typed.
- **Persist the queue.** Stale text could be carried into a different session and introduce a new disk write path.
- **Add a queue-focus mode.** A separate keyboard mode would add an extra escape before a stop. Taking an item back to the composer keeps the existing editing route.

## Consequences

### Positive

- A person can prepare the next instruction while work runs.
- A stop preserves the draft, and the queue pauses before late settlement can dispatch it.
- The same evidence contract covers both hosts while preserving deliberate card input.
- A released message uses the normal turn, tool policy, history and attachment paths.

### Negative

- A quiet-period wait can suppress input at the question card when the current draft was just being edited. The card explains the wait.
- Typing during a docked approval does not add to the draft. The draft typed before the card stays available.
- `auto` can run several queued turns without another user action when each turn ends cleanly. The queue shows the risk and stops on interruption or failure.
- Terminal chord support varies. Stopping first and waiting for the idle prompt preserves the two-step route.
- Queued file content may change before release. The chosen file is re-read through the existing floor, and a refused read pauses the queue.

> Implementation note, 2026-12-02. Unit 7 takes the optional steer cut line. The terminal route uses a standalone
> `Esc` and an idle `Enter`; `↑` at an empty draft restores the newest waiting item. The installed Ink input
> shape and tmux observation are recorded in the [implementation log](../roadmap/phases/mvp-5/implementation-log.md#u7-terminal-key-evidence).

> Amended 2026-12-02 by [ADR-0169](0169-queued-messages-have-deliberate-next-actions.md). A plain composer `Esc` during an active model turn now continues the pending messages after settlement. This supersedes the composer stop rule in §§5–6 and adds focused removal. Other stop owners retain their existing pause behavior.
