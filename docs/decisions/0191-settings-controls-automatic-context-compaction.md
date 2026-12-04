# ADR-0191: Settings controls automatic context compaction

- **Status**: Accepted
- **Date**: 2026-12-04
- **Related**: [ADR-0062](0062-context-compaction-and-cli-history-commands.md), [ADR-0096](0096-a-request-is-measured-before-it-is-sent.md), [ADR-0099](0099-compaction-has-an-idle-budget-outcome-and-an-unknown-window-policy.md), [ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md)

## Context

Automatic compaction already accepts an enable flag and a context fraction in repository
configuration. The operator has no Settings control for the behavior across projects. A
percentage is easier to relate to the context usage shown in chat than a TOML fraction.

## Decision

**Add automatic compaction and its context threshold to `/settings context` as operator defaults.**
Store the switch and threshold in `[preferences]` using the existing boolean and fraction
semantics. Show and edit the threshold as a percentage. Offer a reset to the built-in default
of 80% and keep the switch on by default. Explain that the projected next request drives the
threshold, and that a request that would exceed a known window can require earlier compaction.

Resolve a repository's existing `[chat]` values before operator defaults, in project and then
workspace order. Show the effective value and its source when a repository overrides the saved
preference. The saved defaults take effect in new or reopened chats. When the selected agent
declares its own memory policy, that policy continues to determine whether compaction is
allowed. Existing unknown-window, self-managed provider, reservation and budget behavior
continues to apply. Explain how to run `/compact` manually and that the automatic threshold
governs only automatic compaction.

Making the switch override an authored agent would give a global setting authority over the
agent's memory contract. Making a threshold editable only through repository TOML would still
require editing each project. An operator default with visible precedence preserves authored
behavior and gives people a control for their ordinary chats.

See [operator settings](../reference/cli/settings.md), the [config contract](../reference/contracts/config-spec.md)
and [measured compaction](../reference/contracts/agent-session-spec.md#measured-compaction-and-one-shot-recovery).

## Consequences

### Positive

- People can manage ordinary chat compaction through a discoverable toggle and percentage.
- The UI can explain when repository or agent configuration determines the effective behavior.

### Negative

- A low threshold can cause earlier or more frequent summarization requests. The editor
  explains that compaction uses a model request and keeps the current default one reset away.
