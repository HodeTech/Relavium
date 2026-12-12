# ADR-0172: Settings edits operator preferences one row at a time

- **Status**: Accepted
- **Date**: 2026-12-02
- **Related**: [ADR-0063](0063-cli-config-write-contract.md), [ADR-0148](0148-a-user-started-report-setting-or-flow-is-a-centred-popup.md), [ADR-0171](0171-agent-turn-limits-are-opt-in.md), [MVP-5 Unit 10](../roadmap/phases/mvp-5/unit-10-settings.md)

> **Amended 2026-12-03 by [ADR-0173](0173-settings-maintenance-keeps-preferences-and-history-separate.md).**
> The Home can restore the editable preferences through one explicit,
> guarded operation with a recovery copy. Ordinary editing keeps the per-row
> contract. Recoverable local history maintenance uses its own confirmation.

## Context

The CLI has dedicated settings popups for model selection, reasoning effort,
mode and permissions. ADR-0171 calls for an editor for three opt-in turn
limits. Other operator-owned settings already have a TOML contract. A shared
entry point can show which file a person is editing, when the runtime reads
that value and whether a project, an agent or a flag changes its effect.

## Decision

**Add one searchable `/settings` popup for operator preferences and commit one
setting per action.** Place it on the Home and both idle chat hosts. This is
the operator-preference exception to
[MVP-11 OD-2 and D81](../roadmap/phases/mvp-11.md#72-decisions-od-1-to-od-23).
The Home owns installation and repository-layer facts. Chats show the
current driver and saved operator values. Each host identifies the operator
file, including the file selected by `--config`. A full path is available in
the popup when space limits its summary.

Use the existing popup host, including its input ownership and terminal
guards. Route links through the existing command ports and respect their
availability. The bare palette action opens the section list. Typed section
names open a section and carry no write capability. The popup contains a
section list, an active section and search scoped to the available sections.
Add a bounded integer entry step to the host that reuses its text and paste
ownership. Keep the exit and apply keys visible in both renderers.

An ordinary change commits at `Enter` or the explicit reset action. A
guarded change and a write that would reformat an operator file require a
separate `Ctrl+Y` after their combined disclosure. A no-op causes no write
or confirmation. A saved result names the selection and file and stays in
the popup. This refines ADR-0148's persistent Done rule for this popup.
`Esc` discards a draft, steps back or closes. Sheet arrival dismisses the
popup, including pending answers. Use the live driver's actual limits in
chat. Removing the operator key turns off that operator limit. Repository
and agent values can still apply. Editing a preference leaves the live
driver and its waiting messages in place. Show the risk of removing a
count in `auto`, and explain that lowering a global cap can make repository
values above the new cap fail on a later load.

Keep the closed typed setters and the strict, atomic publication contract of
ADR-0063. Extend the internal updater to return a validated full operator
configuration so explicit setters can update selected keys beyond
`[preferences]`. Discovered project and workspace layers are read-only.
An explicit `--config` may name an operator file inside a repository.
Secrets, provider authorization and MCP definitions stay outside this
popup's edit surface. The host's starting-mode observer keeps the existing
admission and revocation contract.

**Add conditional publication to the shared writer.** Capture the descriptor
identity and exact contents of the file used to prepare the write, or its
absence. Recheck the identity and contents before work and again immediately
before rename. Revalidate applicable repository layers before publishing a
limit. A stale edit needs a fresh action and disclosure. This hardens the
documented last-writer-wins path. The final check and rename remain distinct
operations. Cross-process serialization would require a separate decision
covering the explicit-target and operator-home contracts on every supported
platform. In particular, an older writer or external editor cannot participate
in a new guard.

Guard transitions that enable third-party metadata refresh, enable automatic
project Notes capture, restore provider prefix caching, toggle Undo coverage,
or shorten Undo retention. Apply the same rule to a reset with the same
effect. The unit plan owns the transition and effect details. Opening
Settings does no network or credential work. Use one CLI registry for
editors, links, readouts and file-only decisions, checked against the schema.
Values and bounds come from the runtime. Keep the one-hour prompt-cache
option file-only while chat uses the short lifetime. Provider key management
belongs to `/providers`. MCP configuration remains file-only.

Make this MVP-5 Unit 10 before Unit 9, with one cumulative D64 cycle across
its internal implementation commits. This advances the settings portion of
Phase 2.6.L. Later appearance, language and catalog controls extend the same
command.

A single screen-wide Save would let an incoming sheet discard unrelated
pending changes. A flat config listing, per-key commands and a generic
setter would make authority and scope harder to see at the point of action.
The older 2.6.L screen design would duplicate the popup and its entry point.
The TOML file remains available for choices that need a dedicated editing
flow.

## Consequences

### Positive

- Operators can find and edit turn limits, see when they apply and keep their
  current conversation.
- Later settings can reuse the same navigation, writer, disclosure and
  coverage rules.

### Negative

- Changing several settings publishes several atomic writes. Show the result
  beside the current setting and reuse the existing frame and effect guards.
- Reformatting authored TOML can remove comments and reorder keys. Disclose
  the effect when existing text differs from the canonical serialization.
- An uncoordinated writer may change the file in the remaining check-to-rename
  window. Describe the bound and exercise observed conflicts in verification.

## Verification

Use the [unit plan](../roadmap/phases/mvp-5/unit-10-settings.md) to verify
terminal ownership, comparison against the admitted revision, configuration
authority, both rendering modes and the independent review cycle.

## MCP management amendment — 2026-12-07

[ADR-0193](0193-mcp-registration-and-default-agent-authority-are-separate.md) adds typed MCP registration management through its own Home, chat and shell entries. MCP stays outside `/settings`. Its writer preserves the prepared publication rules and has the [narrow operator-global target](../reference/contracts/config-spec.md#mcp-registration-writes--mvp-9).
