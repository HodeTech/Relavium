# MVP-12 unit 3H — Choose a model and effort for a worker

> Planned · 2026-12-16 · [Proposed ADR-0231](../../../decisions/0231-offer-reviewed-model-choices-to-the-chat-orchestrator.md) · [Activity](delegation.md) · [Usage](usage-and-budgets.md)

Today the root can choose a task and request tools. In
[buildEphemeralAgent](../../../../apps/cli/src/delegation/catalog.ts) the
host supplies the parent's provider, model and effective effort, including
explicit off. [Catalog launches](../../../reference/contracts/delegation-io.md#the-read-only-floor-child-delegation-and-depth)
use the authored definition. Showing what ran in Activity is already
planned. Letting the root choose an alternative changes who can receive data.

## 3H.1 · Show the actual choice

Start with the existing inherited and catalog paths. Reuse 3B's inspector,
3C's effective tool inventory and 10.4's accounting. Separate **Requested**,
**Allowed at launch** and **Used on attempt**. Inspect the final request
at the adapter seam with synthetic inputs, including explicit off,
provider default, unsupported effort, a lower ceiling, fallback and
failure before dispatch. Never label an effort sent from configuration
alone. Do not store prompts or account bindings to prove it.

## 3H.2 · Give the operator control

**Requires acceptance of ADR-0231 before changing the tool contract or
exposing alternate recipients.** In an idle interactive chat, add **Worker
models** to `/settings delegation`, with a link from the model details.
Home explains how to choose in a chat. Keep the default **Inherit this
chat**. Make **Let this chat choose** reversible and scoped to this chat.
Use the existing model list, search, details and availability explanations
from [unit 10](management.md). No account check, discovery call, paid
probe or model request on browse.

```text
  Worker models                                  This chat only
  > Inherit this chat                            Current
    Let this chat choose                         Review options

  Available to the root after review
    Model A   Work       Read tools    Off, Low     Current route
    Model B   Research   Read tools    Low, High    Price unknown
  Unavailable
    Model C   Personal   No tool support for this task

  Space select   Enter review selection   Esc keep current
```

The first two rows show the mode choice. The following list is the next
step when **Let this chat choose** is selected. Use Space to select a row,
Right to edit allowed effort levels and Left to return. Keep disabled
options inspectable with a reason. Review requires at least one valid
selection. In an active selection offer **Return to inheritance** with a
withdrawal summary. Preserve the prior effective set on Back or failure.
Settings stays unavailable during a running turn. Keep the existing stop
and inspection routes visible then. A stopped turn alone does not withdraw
the selection. Show the idle Settings route to remove it. An external
credential change or withdrawal fences sends even while the UI is busy.

- Show provider, model, distinguishable connection, task compatibility,
  supported efforts, usable context and output bounds when known, price
  coverage and effective chat and worker limits. Mark unsupported versus
  unknown. Allow narrowing effort per model. Never guess a capability,
  substitute another account with the same name or rank unknown cost as
  cheap. A text-only candidate is eligible only for a compatible explicit
  tool-free task and a qualified protocol.
- Preview what the root can learn about each option, which provider may
  see the assignment, role, context, file references, later tool results
  and answers, and which parent receives results or questions. Include
  extra charges and the limits of withdrawal. Apply the existing visible,
  fresh guarded consent. Keep Cancel selected. No implied opt-in from
  connecting, favoriting, choosing a default, enabling Auto or approving
  a reviewer. Do not let the repository, a worker or a tool edit the list.
- Freeze a bounded set of reviewed deployment identities and permitted
  effort values in memory. Test eight selected options as a starting point, paginate the local
  candidate list and choose the bound from measured prompt overhead and
  the smallest supported model window. No silent truncation. Clear on clear, exit, resume,
  project or root connection change. Invalidate affected choices on
  revocation, changed credentials, capabilities or route. Do not include
  the selection in an export, saved agent, Notes, a workflow or a future
  chat. A previously sent request cannot be withdrawn.

## 3H.3 · Let the parent request a compatible option

1. In `packages/shared` validate a bounded choice and effort request for
   one-off launches. Keep the old call valid. Define the exact contract
   once in [delegation I/O](../../../reference/contracts/delegation-io.md).
   In `packages/llm` consume existing route-specific capabilities and
   effort mapping. Keep vendor types private. In `packages/core` expose
   the optional selection only with a host offer. Enforce strict validation
   even if a provider ignores schema constraints.
2. Supply the interactive root a short host-generated menu of temporary
   references, safe model labels, capabilities, evidence-backed constraints,
   allowed effort levels and price coverage. Keep identities, endpoints,
   account labels, secrets, free-form provider descriptions and unselected
   models private. Recompute the offer at a request boundary. Do not let a
   cached prompt, forged reference or replayed earlier turn select a route.
3. Teach the root to follow explicit user constraints first. For a small
   inventory prefer a capable lower effort. For an in-depth comparison
   allow a stronger approved effort. Omitted choice keeps inheritance.
   An explicit alternate without effort uses its reviewed default. An
   explicit unsupported choice returns a bounded reason and the available
   remedy. No silent downgrade, speculative retry or fallback to another
   account. A refusal before acceptance counts as zero launches.
4. In `apps/cli/src/delegation/{catalog,host,session}.ts` validate again
   on construction and immediately before every send, continuation, retry
   and result relay. Verify the root, originating offer, connection binding,
   selected deployment, effective capabilities, data provenance, parent
   grant, depth, concurrency and both budgets. Only the exact retained
   root deployment gets [ADR-0228](../../../decisions/0228-keep-interactive-model-support-on-the-chat-deployment.md).
   Other candidates need independent qualification. Disable implicit
   fallback for the new explicit selection. Refuse data whose allowed
   recipients cannot be established, including derived Web/MCP evidence.
   The menu cannot expand a prior result's recipient list. Treat any
   untraceable model-derived assignment as restricted when its source
   context has a narrower recipient set. Check the whole source turn,
   including summaries and tool results. Do not rely on detecting copied
   text or on the model reporting which parts it used.
5. A nested one-off specialist inherits its immediate parent's verified selection
   within the original root limits. Do not forward the menu. No change to
   catalog agents, the [reviewer](../../../decisions/0230-bind-the-reviewer-to-the-selected-chat-connection.md),
   command powers or child read-only policy. On withdrawal fence new sends
   immediately, cancel outstanding work where possible, preserve real
   usage and show any uncertain outcome. Block result delivery to a changed
   parent. Keep previously settled work inspectable without replay.

## Exit proof

- [ ] Q13 uses two independently authorized test deployments and a third
  excluded one. Assign two specialists on the same turn with different
  efforts. Match actual receiver, tool subset, adapter parameters and
  recorded usage to Activity. Repeat an omitted choice, explicit off,
  required reasoning, identical model names on two accounts, unsupported
  tools, absent tariff and a nested worker.
- [ ] Rotate a key between selection and launch, withdraw a route mid-tool, change
  parent, replay an old reference after resume and attempt an unapproved
  fallback. Zero unauthorized sends, no task contents in refusal or
  telemetry, no orphan slot, no duplicate receipt. Check both tool schemas
  and direct dispatch, including Auto and a child trying to widen access.
- [ ] Preserve same-model coverage from [the MVP-9 worker test](../../../../apps/cli/src/delegation/catalog-worker.test.ts).
  Verify rollback drops the offer and refuses stale explicit requests while
  legacy launches and historical summaries remain readable. Require full
  D64, MVP-9 route review and the separate delegation security sitting.
