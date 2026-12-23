# ADR-0266: Separate command isolation from approval

- **Status**: Accepted
- **Date**: 2026-12-22
- **Amends**: [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md), [ADR-0174](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md)
- **Related**: [Local first](../standards/architectural-principles.md#3-local-first-by-default), [Auto](0174-auto-acts-on-its-own-once-the-person-has-accepted-its-risks.md), [project grants](0185-confine-eligible-commands-from-the-current-project.md), [effective access](0223-separate-configuration-from-effective-access-in-the-cli.md), [host checks](0265-check-node-setup-by-host-capability.md)

> Amended 2026-12-23: The amendment list above records the two decisions narrowed
> by the Protected and Isolated preferences in this decision.

## Context

A person can approve a command and still require the operating system to limit
its effects. Today Auto can run ordinary commands locally. Its optional Node
profile can generate setup warnings before a person needs it. A single Auto
switch cannot express a hard requirement that applies to a workflow as well.

## Decision

Add an operator preference for **Command isolation**. Keep the existing
[approval policy](../reference/cli/command-permissions.md) in Standard.
Preserve existing project obligations, opt-ins and session observations.
No migration grants access. Amend ADR-0174 for the two stricter choices.
Both may only narrow an existing approval. Amend [ADR-0156](0156-commands-run-confined-by-the-operating-system-where-it-can.md)
for these choices. Before a person approves, name the route on the card.
A direct Node test in Ask or Accept edits also requires its own card and
verified opt-in. State that checked changes can reach the project. Never
transfer the Node grant to a different environment. Apply the command boundary to
interactive commands, noninteractive invocations and workflow start and resume.
Keep the selected ceiling for the life of the chat host, including model
changes. A new invocation reads the operator config again.

In Protected, a supported operation requires a verified environment. An
out-of-scope command requires a person's explicit local approval. Auto risk
acceptance, a model verdict, a verify family and repository allowlists alone
cannot provide it. Offer once and eligible exact session grants, keeping
sensitive commands once-only. Bind local session answers to the inspected
executable, directory and exact arguments. Recheck at dispatch. Saved
results never authorize another command. Keep durable access limited to reviewed
project profiles with withdrawal. Restoring persistent command wildcards
would revive the stale permissions retired by ADR-0174. In Isolated, refuse
unsupported commands. Neither option can silently retry locally. Keep Plan,
instruction, network and evidence restrictions. No approval can create a
missing runtime. Model requests, file tools and service connections have
their own policies.

Show the saved preference separately from the effective session and verified
capabilities. A preview uses local parsing and existing observations only.
It confers no authority. Repeat all launch checks. Expose only closed facts
about execution to the live view. Keep replay separate from a new launch.
An unselected optional feature does not warrant a repair warning.

An additional approval mode would conflate consent and enforcement.
Treating a setup failure as absence of support would admit an unintended
local execution. Requiring an extra runtime to open chat would prevent
operators from resolving their settings.

## Consequences

### Positive

Existing projects retain their guarantees. An unanswered request cannot
authorize a new local command. A user can choose stronger limits without
changing their approval mode.

### Negative

Some commands stop or need review. Explain local file and network exposure,
the unavailable capability and the next action in the current surface.
An older CLI may reject a new preference through strict config validation.
Keep the absent key equivalent to Standard.
