# ADR-0171: Agent turn limits are opt-in

- **Status**: Accepted
- **Date**: 2026-12-02
- **Related**: [ADR-0136](0136-a-turn-asks-to-continue-at-a-checkpoint-instead-of-dying-at-a-ceiling.md) (amends the defaults and absolute tool-round cap), [ADR-0131](0131-a-round-that-made-progress-resets-the-correction-budget.md), [ADR-0086](0086-absolute-admission-ceilings-on-authored-values.md), [ADR-0097](0097-a-budget-approval-is-an-allowance-not-an-exemption.md) (amends quote sizing for uncapped turns), [ADR-0170](0170-waiting-messages-form-one-follow-up-turn.md), [product constraints](../product-constraints.md)

## Context

ADR-0136 retained a 50-turn session limit, a 32-tool-round checkpoint in an
interactive chat, a 16-tool-round limit for unattended execution, and a 256-round
absolute limit. The session limit stopped a follow-up with waiting messages when
the conversation still fit the model context. A round limit can also stop a single
productive task. Session length and task work are independent of the budget, tool
permissions, and context-window controls that govern the next operation.

The maintainer requested that session and tool-round limits be off by default and
available as explicit choices for an operator or an authored agent. One engine
applies this policy across the CLI and workflow execution.

## Decision

**Apply a session turn limit, a cumulative tool-round limit, or a periodic
continue checkpoint only when a configuration value enables it.** The existing
keys keep their numeric meaning within their published ranges. An absent value
inherits an applicable setting. The default after resolution leaves that limit
off. The engine's 256-round stop becomes the maximum configurable value for a
tool-round limit or checkpoint interval. A turn with limits off can pass 256
rounds, and repeated checkpoint approvals can also pass that count when no hard
limit is set.

- `max_turns` caps user turns in a conversational session. One-shot agent
  invocations and workflow nodes already own a single user turn. A configured
  session cap keeps the existing refusal before egress and queue recovery.
- `max_tool_turns` caps tool rounds in one task on interactive and unattended
  surfaces. Check it before the next round dispatches. Existing explicit values
  for this key now also cap interactive chats.
- `checkpoint_tool_turns` enables the existing continue card at that interval
  where the host can ask. With both tool-round settings enabled, reaching the
  hard limit stops the task before a checkpoint could extend it. A continue
  grants up to the next interval or the remaining hard limit.

Use the existing operator `[preferences]` and repository `[chat]` settings for
chat. Keep project/workspace precedence and validation against a finite operator
setting. With the operator setting absent, a repository may set a value within
the published range. Offer the three optional keys in an agent's `limits` mapping
for standalone and inline agent definitions. An agent setting can add a cap or
tighten the applicable host cap. An agent cannot relax a cap the operator set.
New sessions and reopened sessions use the effective policy and the saved agent
snapshot. Older snapshots without the mapping inherit the current policy.
Document values, merging, and surface coverage in the
[configuration](../reference/contracts/config-spec.md#chat-limits) and
[agent](../reference/contracts/agent-yaml-spec.md) references.

The CLI's `/settings` uses the existing atomic global-config writer to edit the
three operator preferences. Each row has an Off/On control and an integer value
editor while On. The editor shows the published range. Off removes the operator
value, so a project or agent can still supply an effective limit. Show the
operator preference separately from any effective limit supplied by the
currently open context. A successful save takes effect when the host next loads
config and creates or reopens a session. Editing settings does not rebuild an
active chat or move queued messages.

Retain the separate [no-progress correction policy](0131-a-round-that-made-progress-resets-the-correction-budget.md)
and the [per-response tool-call ceiling](0086-absolute-admission-ceilings-on-authored-values.md).
The per-response ceiling bounds a single batch of tool calls. A tool round counts
successive model and tool exchanges over a task. Tool permissions, cancellation,
execution deadlines where available, authored budgets, and context management
continue to govern their own boundaries.

**Keep approvals for a finite amount of money.** ADR-0097's allowance quote for
an uncapped text task with tools uses the existing sizing basis of 17 model requests
with the configured fallback attempts. That figure sizes the proposed allowance.
Execution may keep going within the admitted amount and stays subject to the
pre-egress and debit checks. A capped task uses its configured round limit for
sizing. Keep the displayed amount, durable quote evidence, repricing checks,
exhaustion behavior, and protection against redispatching a task that already
ran tools.

Keeping 50 and 16 as defaults would still stop long productive sessions and
tasks that have the resources to continue. Keeping the 256-round stop for an
uncapped task would impose a fixed stop even with all settings absent. Disabling
the separate per-response and no-progress controls would expand the change to
batch admission and repeated failure recovery.

## Consequences

### Positive

- A saved conversation can continue after 50 turns. Waiting messages follow
  the ordinary queue admission path.
- Productive tasks can continue through the old count thresholds. Operators
  and agent authors can set a smaller limit for work that needs one.

### Negative

- A model making progress can keep using resources for longer. Cancellation,
  execution deadlines and configured budgets still constrain the corresponding
  parts of the work. Explicit limits allow an operator to bound the count.
- An uncapped task can outlast the amount of an approved budget allowance.
  Show the proposed amount, check each attempt, and report allowance exhaustion
  through the existing failure path.
- A higher round count exercises context and receipt retention beyond the old
  backstop. Verify bounded projections and durable replay with a long offline
  task before accepting the change.

## Verification

Use one increment covering shared configuration, engine policy and CLI
integration. Prove that a conversation can pass 50 turns, including after resume
and automatic queue release. In an offline task, pass the old unattended limit,
interactive checkpoint interval, and 256-round stop. Exercise explicit operator,
repository and agent settings, checkpoint answers, hard-limit precedence,
cancellation, no-progress failure, and per-response admission. Verify finite
budget approval, exhaustion, and replay after a restart. Check both chat hosts,
plain and JSON chat, one-shot agent execution and the workflow agent node. Record
long-turn resource measurements and complete the independent reviews and
separate security sitting before close-out.

The settings integration exercises all three rows, toggling and value validation,
an inherited effective limit, the invocation's `--config` target, and a failed
write. It uses the host's existing configuration-write disclosure and terminal
input rules.

> Amended 2026-12-02 by [ADR-0172](0172-settings-edits-operator-preferences-one-row-at-a-time.md). Unit 10 owns the common settings popup and supplies an editor for the separate no-progress correction count. The three optional counts keep this decision’s defaults and precedence.
