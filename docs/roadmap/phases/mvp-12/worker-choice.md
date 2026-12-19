# MVP-12 unit 3H — Select a live model and effort for each job

> [Development results](results.md#live-choices-adaptive-work-and-continuity) · Plan · 2026-12-17 · MVP-A37 and MVP-A41 · [ADR-0240](../../../decisions/0240-select-live-models-for-specialists-and-workflow-nodes.md) · [Dynamic workflows](dynamic-workflows.md) · [Usage](usage-and-budgets.md)

The interactive root must be able to answer “which models can do this job
right now?” before it creates a specialist **or** an agent node. Supply
the same chooser for interactive project authoring, previewing a
plan, dispatching a new task or proposing a replacement. The CLI and
the model see projections of the same decision. Only the operator sees
private configuration. A local check cannot promise provider availability.

Before selecting a new deployment for related work, compare [available
agents](agent-continuity.md#choose-deliberately). A model choice and a
conversation choice are separate. Show when a model change would require
a new agent. Never transfer earlier history as a side effect of switching.

## 3H.1 · Establish what actually ran

[Current one-off workers](../../../../apps/cli/src/delegation/catalog.ts)
inherit the immediate parent's verified deployment and effective effort,
including explicit off. Preserve this when the choice is omitted.
[Catalog launches](../../../reference/contracts/delegation-io.md#the-read-only-floor-child-delegation-and-depth)
keep the definition's selection. An omitted workflow choice follows its
own resolver. Do not infer it from the chat.

Show **Requested**, **Allowed at launch** and **Used on attempt** in
[Activity](delegation.md). Distinguish omitted, default, off, required
reasoning, mapped aliases, effective provider field if known, unavailable
evidence and rejection before send. An adapter parameter proves what
the client requested. A provider's internal effort may be unknown.
Use synthetic transports to verify attempts, retries and existing fallback
paths. Keep private reasoning, credentials and prompts out of receipts.

## 3H.2 · Compute and share choices at the point of use

1. Offer local discovery to the interactive root on demand, including the
   first authoring turn. The root describes purpose, required tools,
   input and result kinds, size, effort constraints and user preferences.
   Validate these against the actual plan. A model cannot label a
   tool-bearing job as text-only to secure admission. Support refinement,
   direct lookup of an approved label, stable paging, cancellation and
   refresh. Distinguish empty, unavailable, changed and more pages.
2. Reuse [provider resolution](../../../reference/shared-core/provider-and-model-resolution.md)
   and [management](management.md). Intersect installed adapters, effective
   signed and packaged facts, account and operator policy, live binding,
   current approvals, actual host tool subset, mode, resource limits,
   recipient restrictions and available budget. Apply explicit denials
   and retirements. Use last verified local state and label unknown
   health. Browsing makes zero generation, discovery, credential validation
   or paid probe requests. Never print secrets or enumerate remote accounts.
3. Make all eligible, shareable choices reachable. The first response can
   expose already authorized choices. When others require permission,
   present **Review models for this task** inline. Offer the same review
   from the idle delegation settings with existing search and details.
   No preconfigured shortlist, favorite flag, arbitrary first eight or
   special setup screen is required. Avoid a full catalog in each prompt.
   Use deterministic pages within the caller's context allowance.
4. Let the operator inspect exclusions and the action that can fix each
   one. Share a bounded public view with the root only for permitted
   entries. Exclude private aliases, account labels, endpoint URLs,
   descriptions, paths, connection counts and evidence from unshared
   entries. Give two connections to the same model distinct temporary
   choices. Allow the operator to distinguish accounts locally. Never
   use a display name, cursor or array position as authorization.

### Decision inputs

| Dimension | Facts the root can compare for authorized choices | Admission and explanation |
|---|---|---|
| Job and identity | Public provider and model label when shareable, opaque choice, purpose and freshness | Separate specialist, workflow and portable authoring intent. Check route, deployment, account, protocol and binding privately. |
| Input and output | Effective text, image, audio and other supported kinds in each direction, streaming, structured results and schema support | Intersect model support with what this adapter, tool and execution path can deliver. Explain a text-only path even when a model supports media elsewhere. |
| Actions | Tools, parallel calls, allowed requested subset, per-response ceiling, independent concurrency | Reject required missing tools before launch. Offer a compatible tool-free task only when it meets the goal. A provider capability never grants a tool. |
| Reasoning | Permitted efforts, mandatory or optional thinking, off, aliases, default and budget interaction | Map supported equivalents transparently. Reject an unsupported explicit value. Never convert unknown to off. |
| Capacity | Usable context after reserved instructions, tools and inputs, output allowance, reasoning headroom, request and account ceilings | Distinguish hard provider evidence, local bounds, estimated size and unknowns. Offer splitting, narrowing or a compatible option before expensive work. |
| Cost and cache | Input, output and applicable cache read/write prices with unit and currency, pricing coverage, supported cache behaviour, relevant limits | Separate potential savings from actual hits. Apply applicable tiers, time and account rules. Unknown prices remain usable where policy permits and cannot satisfy a verified cap. |
| Evidence | Supported, bounded attempt, unavailable or unknown for the requested operation | Carry evidence revision and applicable fallback policy internally. A changed capability invalidates a stale choice even when the route ID is unchanged. |

Reconcile contradictory sources with the existing resolution owner.
[ADR-0228](../../../decisions/0228-keep-interactive-model-support-on-the-chat-deployment.md)
applies the interactive exception only on the retained exact root
deployment. Alternate specialists require independent qualification.
[ADR-0239](../../../decisions/0239-allow-bounded-catalog-attempts-in-workflows.md)
allows independent workflow attempts, including eligible personal
catalog routes. A user must see why the same model can be selected for
one operation and excluded from another. No universal price, paid trial,
tool test or numeric provider limit requirement.

### Review and withdrawal

```text
  Review models for this task                         This chat
  Share with the root     Public names and usable capabilities
  Receive project data    Only for the roles selected below

    Savant 1.4   Work       Scout and review     Low, High    Price unknown
    Grok 4.7     Research   Synthesis only       Default      Reports only
    Model C      Personal   Unavailable          Missing required tools

  Return summaries to this chat   Additional requests may cost money
  Space select   Right details   Enter review   Esc keep current
```

This illustrative operator view shows a possible selection. Resolve real
facts on use. Review which options the root sees, intended roles and
efforts, receivers of file contents, derived reports, follow-ups and
questions, the return path and potential charges. Permit discovery only,
task-scoped authorization or a revocable chat scope. Bind task scope to
the run or launch and the reviewed data classes, recipients and purpose.
Use [unit 6](reviews-and-questions.md) with Cancel selected. One grouped
decision can cover all explicitly shown flows. Do not reprompt for each
branch inside scope. A new recipient or wider transfer requires fresh
review. Cancel keeps the existing set and permits a compatible inherited
request. Do not repeatedly reopen a declined card in the same turn.

An idle user may narrow effort or restore inheritance. While busy,
provide inspect, withdraw and stop through the active decision or
Activity. Fence new calls on withdrawal even if Settings is unavailable.
Explain already sent data and costs. End task dispatch at settlement.
End both scopes on reset, replacement, exit, resume, project or root
change. A changed credential, route, grant or catalog requires recomputation.
Never export references, recipient permissions or account bindings.

### Return a settled result

Show the return path and its expiry in the grouped decision. A busy
parent can receive a result after its child has released the live slot.
For task scope reserve only the reviewed return of that exact result
version to the bound immediate parent for the original purpose. Validate
each nested hop separately, including any derived report. The right covers
one bounded delivery turn under the existing mode and spending rules.
It cannot start work, change recipients, renew a task or disclose the
roster. Questions require an active assignment.

Recheck each frame inside the parent turn lock and before every send.
End the reservation on explicit consumption, supersession, stop,
withdrawal, owner loss, the displayed return deadline or the delivery
outcome, whichever comes first. Bound the wait by count, bytes and time
even while the parent is busy. Use the original deadline where stricter.
An uncertain attempt stays uncertain. Never auto-retry it. Hold expired
or ineligible results for permitted local inspection. Require fresh
authority for any later disclosure outside a valid chat grant. Show
the disposition without exposing a withheld report to the parent model.

## 3H.3 · Select, explain and revalidate

- Apply explicit user constraints first. For feasible candidates prefer
  a fit for the role, enough headroom and the least extra disclosure.
  Compare expected cost and latency only on comparable evidence. Prefer
  inheritance when equivalent. Break ties deterministically and give a
  short reason based on public facts. No hidden provider preference.
  A cheap inventory can use lower allowed effort and a subtle review
  higher effort. A named unavailable model produces a precise alternative
  for the user's decision. No silent downgrade or cross-account fallback.
- In `packages/shared` validate bounded discovery, choice and effort inputs.
  Define them once in [delegation I/O](../../../reference/contracts/delegation-io.md)
  and link the workflow operation to the common owner. Keep vendor mapping
  inside `packages/llm`. In `packages/core` accept choices only on a
  host offer. In `apps/cli` use the same policy in authoring, delegation,
  inline planning and dispatch. Reject forged arguments even if a provider
  ignores schema constraints. No control for nested agents or the
  [reviewer](../../../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md).
- Bind to the originating grant, caller, project, scope, operation and
  current generation. Revalidate before construction, reservation, every
  send, tool continuation, retry and relay. Respect parent, depth, task,
  concurrency and spending ceilings. A nested specialist inherits the
  verified immediate parent within root limits. On mismatch stop before
  sending, release unused reservations and refresh. An old approval,
  stale page, replayed reference or matching model name cannot rebind.
- Intersect recipient permissions across the whole contributing context,
  including role, assignment, history, quoted evidence, summaries, file
  reads, Web and MCP results. Carry restrictions through fan-out, join,
  questions, answers and result relay. Treat untraceable derivatives as
  restricted. Use isolated, explicitly permitted inputs or withhold the
  job. Model assurances, paraphrase and redaction alone prove no permission.
  Never authorize previously forbidden disclosure through the chooser.
- When withdrawing, cancel outstanding work where possible. Keep slots
  until settlement. Preserve usage and uncertain delivery. Do not deliver
  results to a changed or ineligible parent. Keep safe summaries readable.

### Bind a choice to a plan entry

Follow [ADR-0210](../../../decisions/0210-bind-each-plan-entry-to-its-selected-deployment.md)
per occurrence. Keep an immutable host binding outside portable YAML for
each run, revision, owning task or agent, primary or ordered fallback
position and expected provider/model pair. A retry has its own admission.
Reordering, overriding or changing the plan invalidates affected bindings.
Rebind unchanged entries to a new revision only after proving equivalence
and rechecking authorization. Never resolve siblings through a shared
pair-only cache. No new fallback chain from model input.

For generated YAML, resolve each catalog reference uniquely. A node's
model override keeps the agent's provider. Use separate inline agent
definitions for distinct providers or agent-level efforts. Refuse a
fixed snapshot when a required distinction, such as two local accounts
for one pair, cannot be expressed safely. Recheck at review, publication
and confirmed launch. Keep [isolated preparation](../../../decisions/0209-chat-drafting-can-use-a-qualified-catalog-connection.md)
tool-free and its private drafts on their selected model. In that path
use host preflight only. An interactive root can compare eligible choices
for a project definition. Never inject its chooser into a private drafting
request or treat an account choice as portable.

## Exit proof

- [ ] Q13 and Q20 cover inherited, catalog and explicit launches with two
  authorized deployments, a third excluded one, repeated model names,
  an unpriced route, aliases, off and required thinking. Verify the wire
  and ledger for both a worker and node. Repeat with multiple pages,
  restricted metadata, empty results and a distribution change mid-page.
- [ ] Rotate a key mid-launch, withdraw mid-tool, change parent, revoke
  vision or tools, forge a reference, switch purposes and attempt an
  unapproved fallback. Check direct dispatch, Auto and a nested worker.
  Zero unauthorized sends, content leaks, orphan slots or duplicate receipts.
- [ ] Preserve [MVP-9 coverage](../../../../apps/cli/src/delegation/catalog-worker.test.ts).
  Rollback drops new offers, rejects explicit stale requests and retains
  inherited launches and history. Require full D64, route review and a
  separate delegation security sitting.
