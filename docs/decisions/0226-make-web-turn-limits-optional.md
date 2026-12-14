# ADR-0226: Make Web turn limits optional

- **Status**: Accepted
- **Date**: 2026-12-15
- **Related**: [Local-first](../standards/architectural-principles.md#3-local-first-by-default), [Turn limits](0171-agent-turn-limits-are-opt-in.md), [Settings](0172-settings-edits-operator-preferences-one-row-at-a-time.md), [Auto](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)

## Context

Three searches or five page reads can end research before the agent has
enough evidence. The maintainer wants to choose these limits separately
in Settings. One search can use a personal Exa account. Its charges
are independent of the model budget.

## Decision

Amend [ADR-0225](0225-keep-web-evidence-at-the-turn-limit.md) only for
the source and default of the two limits. Offer **Web searches per turn**
and **Web page reads per turn** under `/settings limits`. Each is an
optional operator preference, absent by default. Off means no count
limit for that operation. Access and withdrawal remain in
`/permissions`. Keep the previous counts as suggestions when opening
an empty editor. Accept 1 to 1,000 inclusive, a range matching the
session turn editor. Removing the preference restores Off.

Read these values when building or reopening interactive chat. Show
the current and saved values separately. No project or authored agent
may change the operator's Web limits. Confirm an increase or removal
of a saved Web cap. The Home's existing restore confirmation must
explain the effect on search charges.

Apply the search setting across account-free Exa, selected guided
search and personal Exa API search. Apply the page setting only to
built-in research GETs. A new user message starts fresh counts.
Keep one active request, count sent failures and preserve earlier
evidence on exhaustion. Advertise the actual limit when present.
Keep the general tool, model, response size and timeout controls,
service stops and request reviews in force.

Update [ADR-0224](0224-review-built-in-web-requests-at-use.md)'s Auto
disclosure to version 6. Earlier acceptance cannot authorize unattended
research under the new defaults. Retain project choices. Explain that
this includes previously selected paid accounts and queued turns. They
can spend credits without a per-turn search limit. Display the default
and the Settings path in the account review and details. Saving a
key, testing it and selecting it for a project remain separate actions.

## Consequences

### Positive

- Research can continue past the former counts. A person can bound
  paid searches while keeping public page reads unrestricted.
- A saved cap works across projects, with no extra setup per site.

### Negative

- An unattended turn can cost more. The model guidance still calls
  for one focused search first. Each provider retains its own limits.
- Older Auto users must review the change once. An open chat keeps
  its existing limits until replaced or reopened.
