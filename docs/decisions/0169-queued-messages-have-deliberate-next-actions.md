# ADR-0169: Pending chat messages continue after a composer stop

- **Status**: Superseded by [ADR-0170](0170-waiting-messages-form-one-follow-up-turn.md)
- **Date**: 2026-12-02
- **Related**: [ADR-0115](0115-one-interrupt-keymap-for-the-interactive-cli.md), [ADR-0119](0119-an-interrupted-turn-stays-as-a-content-free-marker.md), [ADR-0129](0129-the-approval-card-is-docked-bounded-and-says-only-what-matters.md), [ADR-0132](0132-the-model-can-ask-the-user-a-structured-question.md), [ADR-0157](0157-input-typed-ahead-is-queued-and-never-answers-a-card.md), [Unit 7](../roadmap/phases/mvp-5/unit-7-input-and-entry.md), [ADR-0170](0170-waiting-messages-form-one-follow-up-turn.md) (supersedes this)

## Context

People write follow-ups while a chat is working. They expect those messages to
be handled after the answer ends, including when they use `Esc` to move on from
the current answer. The original Unit 7 behavior paused the queue on every
interruption. That required a second, empty-composer submission and could send
a newly written draft ahead of the pending follow-ups. Numbered previews also
suggested that the strip was a task planner.

## Decision

**A normal completion or a plain `Esc` that stops the active model turn from
the composer lets pending messages continue.** `Esc` carries that intent when
a message is already pending at the key press. Wait for the stopped turn to
settle, then use the ordinary chat admission for one distinct user message at
a time in arrival order. Every subsequent clean turn releases the next pending
message. Preserve the unsent draft and its attachments. Show `Esc stop & continue`
when this route applies. When `auto` can act without asking, keep that fact in
the waiting-message strip.

A stop at an approval, question, checkpoint or shell command keeps the existing
pause boundary. `Ctrl+C` remains the way to stop and pause pending messages,
with its existing exit arming. Closing an overlay keeps its ordinary meaning.
A provider failure, unexpected stop, failed attachment preparation, replacement
or teardown cancels pending continuation. A held `Esc` cannot stop a new turn
that the first press released. Empty idle `Enter` can resume a paused queue.
The existing guards, turn history, attachments, and mode permissions apply to
each released message.

`Enter` from a busy composer adds a follow-up. Empty-draft `↑` takes the most
recent pending message back for editing. Show an unnumbered strip with the
waiting count and bounded previews. Follow-ups are chat messages, with an
implicit arrival order.

A visible, unclaimed first message offers `[Ctrl+X] [q] Queue`. `Ctrl+X` shows
`[q] Queue · Esc back` in the existing hint row. `q` brings the first pending
message into focus. The compact view shows the selected preview and
`[d] Remove next · Esc back`. A separate `d` on the acknowledged view removes
that message and its retained attachments, closes the view, and gives brief
feedback. The active answer and the remaining queue's schedule continue.
The queue can advance while the prefix is open. The focused view holds an
eligible release briefly while the user reads or acts. `Esc` or `Ctrl+C` closes
that view through the existing overlay route. Enter from the queue shortcut
returns to the composer. Use the visible composer `Esc` route to advance during
a model turn.

```text
3 messages waiting
Update the test fixtures for …
[d] Remove next · Esc back
```

The queue shortcut is scoped to the composer. Cards and other input owners
take priority. Tie opening and removal to the same session and first item.
Only an actual rendered, readable preview authorizes removal. When a readable
preview is unavailable, the focused view offers `Esc back` and the message
can still be taken back for editing. A changed head, resize, or lost owner
invalidates that frame. A held removal key cannot remove another item or edit
the draft. Support separately delivered keys and the exact
coalesced `Ctrl+X` plus `q` opening. A coalesced opening with an action cannot
remove a message or submit a draft. Keep the view bounded in both renderers.

### Keyboard evidence and alternatives

- Claude Code likewise advances its waiting input after a plain composer
  `Esc` and offers up-arrow take-back. [Queue controls](https://code.claude.com/docs/en/interactive-mode#queue-messages-while-claude-works) · [Interrupt and steer](https://code.claude.com/docs/en/how-claude-code-works#interrupt-and-steer)
- OpenCode TUI uses `Ctrl+X` then `q` for queue management. Relavium uses that
  opening and its existing `d` removal mnemonic. Codex distinguishes steering
  and queueing and also uses `Ctrl+X` as a shortcut prefix. [OpenCode v2.4.3 bindings](https://github.com/anomalyco/opencode/blob/v2.4.3/packages/tui/src/config/keybind.ts) · [Codex CLI shortcuts](https://learn.chatgpt.com/docs/cli/reference#interactive-shortcuts) · [Codex release notes](https://learn.chatgpt.com/docs/changelog)

The macOS tmux probe delivered `Ctrl+X`, `q`, `d`, and `Esc` as `18`, `71`,
`64`, and `1b`. Ink 7 reports coalesced ordinary bytes as an unclassified chunk.
The existing `Alt+Enter` ambiguity makes the plain `Esc` route preferable.
Legacy terminals encode a coalesced double Escape as `Alt+Esc`. That ambiguous
input retains the existing stop-and-pause behavior. A reported key repeat
from a queue action stays with that action across other keystrokes. An
additional stop-and-send action in the management view would duplicate it.

## Consequences

### Positive

- Follow-ups advance without another key press after the current answer ends.
- An unsent draft stays where the user left it. A pending message can be removed
  while the answer continues.

### Negative

- A follow-up may start after the user stops an incomplete answer. The hint
  states the effect and `Ctrl+C` can stop and pause the pending messages.

## Verification

Use one Unit 7 review increment. Exercise both chat hosts and renderers at the
supported floor, including color disabled. Cover clean completion, composer
stop, repeated stop, `Ctrl+C`, guarded stops, queue release failure, unchanged
attachments and hidden controls. Check separate and coalesced shortcut keys,
preview acknowledgement, removal, stale head, and a new input owner. Reuse the
existing release admission and leave the engine and API unchanged.
